'use client';
import Image from "next/image";
import { actualizarPlantillaSello,crearPlantillaSello,eliminarPlantillaSello,generarPrevisualizacionSello,obtenerArchivoSelloSeguro,obtenerPlantillasSellos } from '@/app/action_module/sellos';
import { useRevisionTablas } from "@/app/componets/tables_recharge";
import { validarArchivo } from '@/app/lib/upload';
import type { BoundingBox,SealConfig,SelloConfigModalProps,WatermarkArea } from '@/tipos/sellos';
import {
AlertTriangle,
Award,
CheckCircle2,
Download,
Edit3,
Eye,
FileText,
Layers,
Loader2,
Maximize2,
Plus,
Sliders,
Sparkles,
Trash2,
Upload,
X,
} from 'lucide-react';
import React,{ useCallback,useEffect,useMemo,useRef,useState } from 'react';
import { toast } from 'sonner';

// ============================================================================
// 1. VISOR DE PLANTILLA CON PDF.JS (object-fit: contain + matriz normalizada)
// ============================================================================

const VIEWPORT_MAX_WIDTH = 520;
const VIEWPORT_MAX_HEIGHT = 700;

interface PageSize {
  width: number;
  height: number;
}

export interface ViewportTransform {
  scaleX: number;
  scaleY: number;
  translateX: number;
  translateY: number;
}

function ProtectedSealThumbnail({ seal }: { seal: SealConfig }) {
  const [loaded, setLoaded] = useState<{ key: string; source: string } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!seal.templatePdfKey) return;
    let active = true;
    void obtenerArchivoSelloSeguro(seal.templatePdfKey).then((result) => {
      if (!active) return;
      if (!result.success || !result.data?.base64) {
        setFailedKey(seal.templatePdfKey!);
        return;
      }
      setLoaded({ key: seal.templatePdfKey!, source: `data:${result.data.mime};base64,${result.data.base64}` });
    }).catch(() => {
      if (active) setFailedKey(seal.templatePdfKey!);
    });
    return () => { active = false; };
  }, [seal.templatePdfKey]);

  if (!seal.templatePdfKey) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-slate-100 text-[10px] text-slate-500">
        Sin plantilla cargada
      </div>
    );
  }
  if (failedKey === seal.templatePdfKey) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-slate-100 p-3 text-center text-[10px] text-rose-700">
        No se pudo cargar la plantilla protegida.
      </div>
    );
  }
  const source = loaded?.key === seal.templatePdfKey ? loaded.source : null;
  if (!source) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-slate-100 text-[10px] text-slate-500">
        Cargando plantilla…
      </div>
    );
  }

  return seal.templatePdfKey.toLowerCase().match(/\.(jpg|jpeg|png)$/) ? (
    <Image src={source} alt={seal.nombre} fill unoptimized sizes="(max-width: 640px) 100vw, 320px" className="object-contain" />
  ) : (
    <iframe
      src={`${source}#toolbar=0&navpanes=0`}
      title={seal.nombre}
      loading="lazy"
      className="absolute inset-0 h-full w-full border-none pointer-events-none"
    />
  );
}

function computeContainBox(
  pageWidth: number,
  pageHeight: number,
  maxWidth: number = VIEWPORT_MAX_WIDTH,
  maxHeight: number = VIEWPORT_MAX_HEIGHT
): { width: number; height: number } {
  const ratio = pageWidth / pageHeight;
  let width = maxHeight * ratio;
  let height = maxHeight;
  if (width > maxWidth) {
    width = maxWidth;
    height = maxWidth / ratio;
  }
  return { width, height };
}

function buildTransform(page: PageSize, box: { width: number; height: number }): ViewportTransform {
  return {
    scaleX: box.width / page.width,
    scaleY: box.height / page.height,
    translateX: 0,
    translateY: 0,
  };
}

async function configurePdfWorker(): Promise<typeof import('pdfjs-dist')> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    const v = pdfjs.version || '4.0.379';
    pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${v}/build/pdf.worker.min.mjs`;
  }
  return pdfjs;
}

/**
 * Renderiza la página 1 del PDF de plantilla sobre un <canvas> con escala "contain" exacta.
 */
function PdfTemplateCanvas({
  source,
  onSize,
}: {
  source: File | string;
  onSize: (size: PageSize) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;

    (async () => {
      let data: ArrayBuffer;
      try {
        if (source instanceof File) {
          data = await source.arrayBuffer();
        } else {
          const res = await fetch(source);
          if (!res.ok) return;
          data = await res.arrayBuffer();
        }
      } catch {
        return;
      }
      if (cancelled) return;

      try {
        const pdfjs = await configurePdfWorker();
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(data) });
        const doc = await loadingTask.promise;
        if (cancelled) return;

        const page = await doc.getPage(1);
        const base = page.getViewport({ scale: 1 });
        const size: PageSize = { width: base.width, height: base.height };
        const box = computeContainBox(size.width, size.height);
        if (cancelled) return;

        const dpr = window.devicePixelRatio || 1;
        const viewport = page.getViewport({ scale: (box.width / size.width) * dpr });
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        canvas.style.width = `${box.width}px`;
        canvas.style.height = `${box.height}px`;

        await page.render({ canvas, viewport }).promise;
        if (!cancelled) onSize(size);
      } catch (err) {
        console.error('[PdfTemplateCanvas] Error renderizando PDF:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [source, onSize]);

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />;
}

// ============================================================================
// 2. COMPONENTE PADRE: GESTOR Y GALERÍA DE SELLOS
// ============================================================================

export function SelloManagementDashboard() {
  const revision = useRevisionTablas("plantillas_sellos", "sellos");
  const [seals, setSeals] = useState<SealConfig[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [editingSeal, setEditingSeal] = useState<SealConfig | null>(null);
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);

  const applySellosResult = useCallback((res: Awaited<ReturnType<typeof obtenerPlantillasSellos>>) => {
    if (res.success && res.data) {
      setError(null);
      setSeals(res.data);
    } else {
      setError(res.error ?? 'Error al cargar los sellos');
    }
    setLoading(false);
  }, []);

  const fetchSellos = useCallback(async () => {
    applySellosResult(await obtenerPlantillasSellos());
  }, [applySellosResult]);

  useEffect(() => {
    let active = true;
    obtenerPlantillasSellos().then((res) => {
      if (!active) return;
      applySellosResult(res);
    });
    return () => {
      active = false;
    };
  }, [applySellosResult, revision]);

  const handleCreateNew = () => {
    setEditingSeal({
      id: -Date.now(),
      nombre: 'Nueva Plantilla de Sello',
      descripcion: 'Descripción del área de sellado',
      templatePdfKey: null,
      templatePdfUrl: null,
      documentArea: null,
      watermarkAreas: [],
    });
    setIsModalOpen(true);
  };

  const handleEdit = (seal: SealConfig) => {
    setEditingSeal(seal);
    setIsModalOpen(true);
  };

  const handleDelete = async (id: number) => {
    if (!confirm('¿Estás seguro de eliminar este sello de la base de datos?')) return;
    const res = await eliminarPlantillaSello(id);
    if (res.success) {
      fetchSellos();
    } else {
      toast.error(res.error ?? 'Error al eliminar el sello');
    }
  };

  const handleSaveSeal = async (updatedConfig: SealConfig, templateFile?: File | null) => {
    const res =
      updatedConfig.id < 0
        ? await crearPlantillaSello(updatedConfig, templateFile ?? undefined)
        : await actualizarPlantillaSello(updatedConfig.id, updatedConfig, templateFile ?? undefined);

    if (res.success) {
      await fetchSellos();
      setIsModalOpen(false);
      setEditingSeal(null);
    } else {
      toast.error(res.error ?? 'Error al guardar la configuración');
    }
  };

  return (
    <div className="w-full min-h-screen bg-slate-100 p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <div>
            <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <Award className="text-blue-600" /> Catálogo de Sellos y Plantillas Base
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Gestiona las coordenadas de inserción de certificados y las marcas de agua registradas en el sistema.
            </p>
          </div>

          <button
            onClick={handleCreateNew}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2.5 rounded-lg shadow-sm transition-all"
          >
            <Plus size={16} /> Crear Nueva Plantilla
          </button>
        </div>

        {loading ? (
          <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3">
            <Loader2 className="w-10 h-10 text-slate-300 animate-spin" />
            <p className="text-sm font-semibold text-slate-600">Cargando sellos...</p>
          </div>
        ) : error ? (
          <div className="bg-white border border-red-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3">
            <AlertTriangle className="w-10 h-10 text-red-400" />
            <p className="text-sm font-semibold text-red-700">{error}</p>
            <button
              onClick={() => {
                setLoading(true);
                setError(null);
                void fetchSellos();
              }}
              className="mt-2 bg-red-600 hover:bg-red-700 text-white text-xs font-bold px-3 py-2 rounded-lg"
            >
              Reintentar
            </button>
          </div>
        ) : seals.length === 0 ? (
          <div className="bg-white border-2 border-dashed border-slate-300 rounded-xl p-12 text-center flex flex-col items-center justify-center gap-3">
            <Layers className="w-12 h-12 text-slate-300" />
            <p className="text-sm font-semibold text-slate-700">No hay sellos ni plantillas configuradas</p>
            <p className="text-xs text-slate-400">Crea un nuevo registro para mapear coordenadas de documentos.</p>
            <button
              onClick={handleCreateNew}
              className="mt-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-3 py-2 rounded-lg"
            >
              Agregar Primer Sello
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {seals.map((seal) => (
              <div
                key={seal.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm hover:shadow-md transition-all flex flex-col"
              >
                <div className="h-48 bg-slate-800 relative flex items-center justify-center overflow-hidden border-b border-slate-200">
                 {seal.templatePdfKey ? (
                    <div className="w-full h-full relative bg-slate-100">

                      <ProtectedSealThumbnail seal={seal} />

                      {/* CAJA: ÁREA DEL DOCUMENTO */}
                      {seal.documentArea && (
                        <div
                          className="absolute border border-blue-400 bg-blue-500/30 flex items-center justify-center"
                          style={{
                            left: `${seal.documentArea.x}%`,
                            top: `${seal.documentArea.y}%`,
                            width: `${seal.documentArea.width}%`,
                            height: `${seal.documentArea.height}%`,
                          }}
                        >
                          <span className="text-[9px] bg-blue-900/90 text-white px-1 rounded font-mono shadow-sm">
                            Documento
                          </span>
                        </div>
                      )}

                      {/* CAJAS: MARCAS DE AGUA / SELLOS */}
                      {seal.watermarkAreas.map((wm) => (
                        <div
                          key={wm.id}
                          className="absolute border border-amber-400 shadow-sm"
                          style={{
                            left: `${wm.box.x}%`,
                            top: `${wm.box.y}%`,
                            width: `${wm.box.width}%`,
                            height: `${wm.box.height}%`,
                            backgroundColor: `rgba(245, 158, 11, ${wm.opacity})`,
                          }}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="text-center p-4 text-slate-400">
                      <Upload className="w-8 h-8 mx-auto mb-1 opacity-50" />
                      <span className="text-[11px]">Sin Plantilla Base</span>
                    </div>
                  )}
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-800">{seal.nombre}</h3>
                    <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                      {seal.descripcion || 'Sin descripción asignada.'}
                    </p>

                    <div className="mt-3 flex items-center gap-2 flex-wrap">
                      <span className={`text-[10px] px-2 py-0.5 rounded font-bold border ${
                        seal.documentArea
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-700 border-amber-200'
                      }`}>
                        {seal.documentArea ? 'Área Documento OK' : 'Sin Área Mapeada'}
                      </span>

                      <span className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded border border-slate-200">
                        {seal.watermarkAreas.length} Sellos / Marcas
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                    <span className="text-[10px] text-slate-400 font-mono">
                      Editado: {seal.updatedAt || 'Reciente'}
                    </span>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleEdit(seal)}
                        className="p-1.5 rounded-lg text-slate-600 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                        title="Editar Mapeo y Sellos"
                      >
                        <Edit3 size={15} />
                      </button>
                      <button
                        onClick={() => handleDelete(seal.id)}
                        className="p-1.5 rounded-lg text-slate-600 hover:text-red-600 hover:bg-red-50 transition-colors"
                        title="Eliminar Registro"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {isModalOpen && editingSeal && (
        <SelloConfigModal
          sealData={editingSeal}
          onClose={() => setIsModalOpen(false)}
          onSave={handleSaveSeal}
        />
      )}
    </div>
  );
}

// ============================================================================
// 3. COMPONENTE HIJO: MODAL EDITOR DE COORDENADAS (MAPPER & PREVIEW)
// ============================================================================

export function SelloConfigModal({ sealData, onClose, onSave }: SelloConfigModalProps) {
  const [activeTab, setActiveTab] = useState<'MAPPER' | 'PREVIEW'>('MAPPER');
  const [config, setConfig] = useState<SealConfig>(sealData);
  const [drawMode, setDrawMode] = useState<'DOC_AREA' | 'WATERMARK'>('DOC_AREA');
  const [selectedWatermarkId, setSelectedWatermarkId] = useState<string | null>(null);

  const [isDrawing, setIsDrawing] = useState(false);
  const [currentBox, setCurrentBox] = useState<BoundingBox | null>(null);

  const [sampleDocUrl, setSampleDocUrl] = useState<string | null>(null);
  const [sampleDocFile, setSampleDocFile] = useState<File | null>(null);
  const [templateFile, setTemplateFile] = useState<File | null>(null);
  const [isDownloadingPreview, setIsDownloadingPreview] = useState(false);

  const canvasRef = useRef<HTMLDivElement>(null);
console.log(">>> DATOS INYECTADOS AL MODAL (sealData):", sealData);
  const [pageSize, setPageSize] = useState<PageSize | null>(null);
  const renderBox = useMemo(() => {
    if (pageSize) return computeContainBox(pageSize.width, pageSize.height);
    return { width: VIEWPORT_MAX_WIDTH, height: VIEWPORT_MAX_HEIGHT };
  }, [pageSize]);

  const viewportTransform = useMemo<ViewportTransform | null>(() => {
    if (!pageSize) return null;
    return buildTransform(pageSize, renderBox);
  }, [pageSize, renderBox]);

  const handlePageSize = useCallback((size: PageSize) => {
    setPageSize(size);
  }, []);
// 1. Estado para guardar el Base64 que viene del Server Action
  const [secureResult, setSecureResult] = useState<{ key: string; source: string } | null>(null);
  const secureRenderSource = templateFile ?? (secureResult?.key === config.templatePdfKey ? secureResult.source : null);

  // 2. Ejecutamos el Server Action
  useEffect(() => {
    if (templateFile) {
      return;
    }

    if (config.templatePdfKey) {
      // The previous response is hidden while a different source is requested.
      let isMounted = true;

      const fetchSecureFile = async () => {
        try {
          const res = await obtenerArchivoSelloSeguro(config.templatePdfKey!);

          if (res.success && res.data && isMounted) {
            const dataUri = `data:${res.data.mime};base64,${res.data.base64}`;
            setSecureResult({ key: config.templatePdfKey!, source: dataUri });
          }
        } catch (error) {
          console.error('Error al descargar el archivo protegido:', error);
        }
      };

      fetchSecureFile();

      return () => { isMounted = false; };
    } else {
      // The previous response is hidden while a different source is requested.
    }
  }, [templateFile, config.templatePdfKey]);

  const [imagenLocal, setImagenLocal] = useState<{ file: File; url: string } | null>(null);
  useEffect(() => {
    if (!(secureRenderSource instanceof File) || !secureRenderSource.type.startsWith("image/")) return;
    const url = URL.createObjectURL(secureRenderSource);
    const timer = window.setTimeout(() => setImagenLocal({ file: secureRenderSource, url }), 0);
    return () => { window.clearTimeout(timer); URL.revokeObjectURL(url); };
  }, [secureRenderSource]);

  const renderSource = templateFile ?? secureRenderSource;
  const imageSource = renderSource instanceof File
    ? (imagenLocal?.file === renderSource ? imagenLocal.url : null)
    : (renderSource?.startsWith("data:image/") ? renderSource : null);

  const hasTemplate = !!config.templatePdfUrl || !!templateFile || !!config.templatePdfKey;

  const isDrawingRef = useRef(false);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const currentBoxRef = useRef<BoundingBox | null>(null);
  const drawModeRef = useRef<'DOC_AREA' | 'WATERMARK'>('DOC_AREA');
  const configRef = useRef<SealConfig>(sealData);
  const blobUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    drawModeRef.current = drawMode;
  }, [drawMode]);

  useEffect(() => {
    currentBoxRef.current = currentBox;
  }, [currentBox]);

  const createBlobUrl = useCallback((file: File): string => {
    const url = URL.createObjectURL(file);
    blobUrlsRef.current.push(url);
    return url;
  }, []);

  const revokeBlobUrl = useCallback((url: string | null | undefined) => {
    if (!url || !url.startsWith('blob:')) return;
    URL.revokeObjectURL(url);
    blobUrlsRef.current = blobUrlsRef.current.filter((u) => u !== url);
  }, []);

  const handleTemplateUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const error = validarArchivo(file, { extensionesPermitidas: ["pdf", "png", "jpg", "jpeg"] });
    if (error) {
      toast.error(error);
      return;
    }
    setTemplateFile(file);
    revokeBlobUrl(config.templatePdfUrl);
    const url = createBlobUrl(file);
    setConfig((prev) => ({ ...prev, templatePdfUrl: url }));
  };

  const handleSampleDocUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const error = validarArchivo(file, { extensionesPermitidas: ["pdf", "png", "jpg", "jpeg"] });
    if (error) {
      toast.error(error);
      return;
    }
    setSampleDocFile(file);
    revokeBlobUrl(sampleDocUrl);
    const url = createBlobUrl(file);
    setSampleDocUrl(url);
  };

  const getCanvasCoordinates = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)),
      y: Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)),
    };
  }, []);

  const onMouseMove = useCallback(
    (e: globalThis.MouseEvent) => {
      if (!isDrawingRef.current || !startPosRef.current) return;
      const coords = getCanvasCoordinates(e.clientX, e.clientY);
      if (!coords) return;
      const start = startPosRef.current;
      const box: BoundingBox = {
        x: Math.min(start.x, coords.x),
        y: Math.min(start.y, coords.y),
        width: Math.abs(coords.x - start.x),
        height: Math.abs(coords.y - start.y),
      };
      currentBoxRef.current = box;
      setCurrentBox(box);
    },
    [getCanvasCoordinates]
  );

  const onMouseUp = useCallback(() => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    const box = currentBoxRef.current;
    startPosRef.current = null;
    currentBoxRef.current = null;
    setCurrentBox(null);
    setIsDrawing(false);

    if (!box || box.width < 2 || box.height < 2) return;

    const mode = drawModeRef.current;
    if (mode === 'DOC_AREA') {
      setConfig((prev) => ({ ...prev, documentArea: box }));
    } else {
      const newWatermark: WatermarkArea = {
        id: `wm_${Date.now()}`,
        label: `Sello ${configRef.current.watermarkAreas.length + 1}`,
        box,
        opacity: 0.8,
      };
      setConfig((prev) => ({
        ...prev,
        watermarkAreas: [...prev.watermarkAreas, newWatermark],
      }));
      setSelectedWatermarkId(newWatermark.id);
    }
  }, []);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!hasTemplate) return;
    const coords = getCanvasCoordinates(e.clientX, e.clientY);
    if (!coords) return;

    startPosRef.current = coords;
    isDrawingRef.current = true;
    setIsDrawing(true);
    const box: BoundingBox = { x: coords.x, y: coords.y, width: 0, height: 0 };
    currentBoxRef.current = box;
    setCurrentBox(box);
  };

  useEffect(() => {
    if (!isDrawing) return;
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [isDrawing, onMouseMove, onMouseUp]);

  useEffect(() => {
    return () => {
      blobUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      blobUrlsRef.current = [];
    };
  }, []);

  const handleOpacityChange = (id: string, newOpacity: number) => {
    setConfig((prev) => ({
      ...prev,
      watermarkAreas: prev.watermarkAreas.map((wm) =>
        wm.id === id ? { ...wm, opacity: newOpacity } : wm
      ),
    }));
  };

  const handleRemoveWatermark = (id: string) => {
    setConfig((prev) => ({
      ...prev,
      watermarkAreas: prev.watermarkAreas.filter((wm) => wm.id !== id),
    }));
    if (selectedWatermarkId === id) setSelectedWatermarkId(null);
  };

  // Petición al Backend para generar y descargar la prueba estampada
const handleDownloadBackendPreview = async () => {
  if (!sampleDocFile) {
    toast.error('Debes seleccionar un archivo PDF de prueba.');
    return;
  }

  try {
    setIsDownloadingPreview(true);
    const formData = new FormData();

    // 1. Adjuntar archivo de muestra del documento
    formData.append('documentFile', sampleDocFile);

    // 2. Extraer los bytes de la plantilla base garantizando binarios válidos
    let finalTemplateFile: File | null = templateFile;

  if (!finalTemplateFile && secureRenderSource) {
      if (secureRenderSource instanceof File) {
        finalTemplateFile = secureRenderSource;
      } else if (typeof secureRenderSource === 'string') {

        // CAMBIO 2: Al ser un Data URI (Base64), 'fetch' lo convierte a Blob en memoria sin usar la red
        const res = await fetch(secureRenderSource);
        const blob = await res.blob();

        if (blob.size === 0) throw new Error('La plantilla base en memoria tiene 0 bytes.');

        // CAMBIO 3: Asignamos la extensión correcta según el tipo MIME que nos dio el backend
        const ext = blob.type.includes('image') ? 'jpg' : 'pdf';

        finalTemplateFile = new File([blob], `template_base.${ext}`, {
          type: blob.type || 'application/pdf',
        });
      }
    }

    if (finalTemplateFile) {
      // Importante: especificar explícitamente el nombre del archivo para multipart
      formData.append('templateFile', finalTemplateFile, finalTemplateFile.name);
    }

    // 3. Serializar parámetros
    formData.append('selloId', String(config.id));
    formData.append('documentArea', JSON.stringify(config.documentArea));
    formData.append('watermarkAreas', JSON.stringify(config.watermarkAreas));

    // 4. Invocar Server Action
    const arrayBuffer = await generarPrevisualizacionSello(formData);

    const blob = new Blob([arrayBuffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Prueba_Estampada_${config.nombre.replace(/\s+/g, '_')}.pdf`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (err: unknown) {
    toast.error(err instanceof Error ? err.message : 'Error al generar la previsualización');
  } finally {
    setIsDownloadingPreview(false);
  }
};

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <div className="w-full h-dvh sm:h-[95vh] max-w-7xl rounded-xl flex flex-col overflow-hidden shadow-2xl bg-white border border-slate-300">

        {/* Header Modal */}
        <div className="flex justify-between items-center px-4 py-3 border-b bg-slate-50 border-slate-200">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Configurador de Plantilla y Bounding Boxes
            </h2>
            <p className="text-[11px] text-slate-500">
              Identificador:{' '}
              <span className="font-mono text-slate-700">
                {config.id < 0 ? 'Nuevo (sin guardar)' : config.id}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-lg">
            <button
              onClick={() => setActiveTab('MAPPER')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                activeTab === 'MAPPER' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Maximize2 size={13} /> Mapear Cuadrícula
            </button>
            <button
              onClick={() => setActiveTab('PREVIEW')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                activeTab === 'PREVIEW' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Eye size={13} /> Previsualizar Certificado
            </button>
          </div>

          <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
            <X size={18} />
          </button>
        </div>

        {/* Workspace */}
        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">

          {/* TAB 1: MAPPER */}
          {activeTab === 'MAPPER' && (
            <>
              {/* Canvas Izquierda */}
              <div className="flex-1 p-4 bg-slate-100 flex items-center justify-center relative overflow-auto select-none">
                {hasTemplate ? (
                  <div
                    ref={canvasRef}
                    onMouseDown={handleMouseDown}
                    className="relative bg-white shadow-lg rounded border border-slate-300 overflow-hidden cursor-crosshair"
                    style={{ width: renderBox.width, height: renderBox.height }}
                  >
                   {secureRenderSource && (!(secureRenderSource instanceof File) || !secureRenderSource.type.startsWith("image/") || imageSource) &&
                      (imageSource ? (
                        <Image unoptimized width={1200} height={1200}
                          src={imageSource}
                          alt="Plantilla base"
                          className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none"
                          onLoad={(e) => {
                            const img = e.currentTarget;
                            handlePageSize({ width: img.naturalWidth, height: img.naturalHeight });
                          }}
                        />
                      ) : (
                        <PdfTemplateCanvas source={secureRenderSource} onSize={handlePageSize} />
                      ))}

                    {/* Render Area Documento */}
                    {config.documentArea && (
                      <div
                        className="absolute border-2 border-blue-600 bg-blue-500/20 flex items-center justify-center text-blue-900 font-bold text-xs shadow-sm"
                        style={{
                          left: `${config.documentArea.x}%`,
                          top: `${config.documentArea.y}%`,
                          width: `${config.documentArea.width}%`,
                          height: `${config.documentArea.height}%`,
                        }}
                      >
                        <span className="bg-white/90 px-2 py-0.5 rounded border border-blue-300 text-[10px] font-mono shadow-sm">
                          Área Documento ({Math.round(config.documentArea.width)}% x {Math.round(config.documentArea.height)}%)
                        </span>
                      </div>
                    )}

                    {/* Render Marcas/Sellos */}
                    {config.watermarkAreas.map((wm) => (
                      <div
                        key={wm.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedWatermarkId(wm.id);
                        }}
                        className={`absolute border-2 border-amber-500 transition-all ${
                          selectedWatermarkId === wm.id ? 'ring-2 ring-amber-400 border-amber-600' : ''
                        }`}
                        style={{
                          left: `${wm.box.x}%`,
                          top: `${wm.box.y}%`,
                          width: `${wm.box.width}%`,
                          height: `${wm.box.height}%`,
                          backgroundColor: `rgba(245, 158, 11, ${wm.opacity})`,
                        }}
                      >
                        <span className="absolute top-1 left-1 bg-amber-900/80 text-white text-[9px] px-1 rounded font-mono">
                          {wm.label} ({(wm.opacity * 100).toFixed(0)}%)
                        </span>
                      </div>
                    ))}

                    {/* Feedback al dibujar */}
                    {isDrawing && currentBox && (
                      <div
                        className={`absolute border-2 border-dashed ${
                          drawMode === 'DOC_AREA'
                            ? 'border-blue-500 bg-blue-500/30'
                            : 'border-amber-500 bg-amber-500/30'
                        }`}
                        style={{
                          left: `${currentBox.x}%`,
                          top: `${currentBox.y}%`,
                          width: `${currentBox.width}%`,
                          height: `${currentBox.height}%`,
                        }}
                      />
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center p-8 bg-white border-2 border-dashed border-slate-300 rounded-xl gap-3">
                    <Upload className="w-10 h-10 text-slate-400" />
                    <div className="text-center">
                      <p className="text-xs font-bold text-slate-800">Cargar Imagen o PDF de la Plantilla Sello</p>
                      <p className="text-[11px] text-slate-500">Formatos soportados: PNG, JPG, PDF</p>
                    </div>
                    <label className="cursor-pointer bg-blue-600 hover:bg-blue-700 text-white text-xs px-3 py-1.5 rounded-lg font-medium transition-colors">
                      Seleccionar Archivo
                      <input type="file" accept="image/*,.pdf" onChange={handleTemplateUpload} className="hidden" />
                    </label>
                  </div>
                )}
              </div>

              {/* Controles Derecha */}
              <div className="w-full lg:w-96 border-l border-slate-200 p-4 flex flex-col gap-4 overflow-y-auto bg-slate-50">
                <div className="p-3 bg-white border border-slate-200 rounded-lg flex flex-col gap-2">
                  <span className="text-[11px] font-bold text-slate-700 uppercase">Archivo base del sello</span>
                  <label className="cursor-pointer flex items-center justify-center gap-2 bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold transition-colors">
                    <Upload size={14} />
                    {templateFile ? 'Cambiar archivo seleccionado' : hasTemplate ? 'Reemplazar archivo' : 'Seleccionar archivo'}
                    <input
                      type="file"
                      accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
                      onChange={handleTemplateUpload}
                      className="hidden"
                    />
                  </label>
                  <span className="text-[10px] text-slate-500">
                    {templateFile?.name ?? (hasTemplate ? 'El archivo actual se conserva si no seleccionas otro.' : 'Formatos permitidos: PDF, PNG o JPG.')}
                  </span>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 uppercase">Nombre de la Plantilla</label>
                  <input
                    type="text"
                    value={config.nombre}
                    onChange={(e) => setConfig((prev) => ({ ...prev, nombre: e.target.value }))}
                    className="w-full mt-1 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <span className="text-[11px] font-semibold text-slate-600">Herramienta de Trazo:</span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setDrawMode('DOC_AREA')}
                      className={`p-2.5 rounded-lg border text-left flex flex-col gap-1 transition-all ${
                        drawMode === 'DOC_AREA'
                          ? 'bg-blue-50 border-blue-600 ring-1 ring-blue-600'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <FileText size={16} className="text-blue-600" />
                      <span className="text-xs font-bold text-slate-800">Zona Documento</span>
                    </button>

                    <button
                      onClick={() => setDrawMode('WATERMARK')}
                      className={`p-2.5 rounded-lg border text-left flex flex-col gap-1 transition-all ${
                        drawMode === 'WATERMARK'
                          ? 'bg-amber-50 border-amber-600 ring-1 ring-amber-600'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <Sparkles size={16} className="text-amber-600" />
                      <span className="text-xs font-bold text-slate-800">Zona Sello/Opacidad</span>
                    </button>
                  </div>
                </div>

                <div className="p-3 bg-white border border-slate-200 rounded-lg flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800">Área de Inserción</span>
                    {config.documentArea ? (
                      <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 flex items-center gap-1">
                        <CheckCircle2 size={10} /> Mapeado
                      </span>
                    ) : (
                      <span className="text-[10px] text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                        Pendiente
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-500 font-mono">
                    {viewportTransform
                      ? `Escala ${viewportTransform.scaleX.toFixed(2)}x / ${viewportTransform.scaleY.toFixed(2)}x · página ${pageSize?.width.toFixed(0)}×${pageSize?.height.toFixed(0)} pt`
                      : 'Normalizando viewport...'}
                  </span>
                </div>

                <div className="flex flex-col gap-2 flex-1 overflow-y-auto">
                  <span className="text-xs font-bold text-slate-800">Sellos y Opacidades ({config.watermarkAreas.length})</span>
                  {config.watermarkAreas.map((wm) => (
                    <div
                      key={wm.id}
                      className={`p-2.5 bg-white border rounded-lg flex flex-col gap-2 ${
                        selectedWatermarkId === wm.id ? 'border-amber-500 ring-1 ring-amber-500' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-800">{wm.label}</span>
                        <button
                          onClick={() => handleRemoveWatermark(wm.id)}
                          className="text-red-500 hover:text-red-700 text-[11px]"
                        >
                          Eliminar
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <Sliders size={12} className="text-slate-500" />
                        <input
                          type="range"
                          min="0.1"
                          max="1"
                          step="0.05"
                          value={wm.opacity}
                          onChange={(e) => handleOpacityChange(wm.id, parseFloat(e.target.value))}
                          className="w-full h-1 bg-slate-200 rounded-lg appearance-none cursor-pointer"
                        />
                        <span className="text-[10px] font-mono w-8 text-right">
                          {(wm.opacity * 100).toFixed(0)}%
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  onClick={() => onSave(config, templateFile)}
                  className="mt-auto bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold py-2.5 rounded-lg transition-colors shadow-sm"
                >
                  Guardar Configuración en Base de Datos
                </button>
              </div>
            </>
          )}

 {/* TAB 2: PREVIEW */}
{activeTab === 'PREVIEW' && (
  <div className="flex-1 flex bg-slate-100 overflow-hidden">
    <div className="flex-1 p-4 flex items-center justify-center overflow-auto">
      {hasTemplate ? (
        <div
          className="relative bg-white shadow-2xl rounded border border-slate-300 overflow-hidden shrink-0"
          style={{ width: renderBox.width, height: renderBox.height }}
        >
          {/* CAPA 1 (z-0): Plantilla Base / Logo de la USC al fondo */}
         <div className="absolute inset-0 z-0 pointer-events-none">
            {secureRenderSource && (!(secureRenderSource instanceof File) || !secureRenderSource.type.startsWith("image/") || imageSource) &&
              (imageSource ? (
                <Image unoptimized width={1200} height={1200}
                  src={imageSource}
                  alt="Plantilla base"
                  className="w-full h-full object-contain select-none"
                />
              ) : (
                <PdfTemplateCanvas source={secureRenderSource} onSize={handlePageSize} />
              ))}
          </div>

          {/* CAPA 2 (z-10 INTERMEDIA): Velo Blanco de Opacidad sobre las zonas del fondo */}
          {config.watermarkAreas.map((wm) => (
            <div
              key={wm.id}
              className="absolute z-10 pointer-events-none transition-opacity duration-150"
              style={{
                left: `${wm.box.x}%`,
                top: `${wm.box.y}%`,
                width: `${wm.box.width}%`,
                height: `${wm.box.height}%`,
                // El velo blanco atenúa el logo del fondo según la opacidad elegida
                backgroundColor: `rgba(255, 255, 255, ${1 - wm.opacity})`,
              }}
            />
          ))}

          {/* CAPA 3 (z-20 SUPERIOR): Documento de Prueba (Siempre legible por encima) */}
          {config.documentArea && (
            <div
              className="absolute z-20 overflow-hidden border border-blue-400/30 shadow-xs"
              style={{
                left: `${config.documentArea.x}%`,
                top: `${config.documentArea.y}%`,
                width: `${config.documentArea.width}%`,
                height: `${config.documentArea.height}%`,
                mixBlendMode: 'multiply', // Permite que la tinta negra se mantenga y el blanco del PDF fusione con el fondo
              }}
            >
              {sampleDocUrl ? (
                <iframe
                  src={`${sampleDocUrl}#toolbar=0&navpanes=0`}
                  className="w-full h-full border-none pointer-events-auto"
                  title="Documento de Prueba"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center bg-blue-50/20 text-blue-500 p-4 text-center">
                  <FileText size={24} className="mb-1" />
                  <span className="text-[11px] font-medium">Sube un certificado de prueba</span>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <p className="text-xs text-slate-500">Primero sube una plantilla base en el mapeador.</p>
      )}
    </div>

    {/* PANEL LATERAL DE CONTROLES */}
    <div className="w-full lg:w-80 border-l border-slate-200 p-4 bg-slate-50 flex flex-col gap-4 shrink-0">
      <span className="text-xs font-bold uppercase tracking-wider text-slate-800 border-b pb-2">
        Prueba de Integración
      </span>

      <label className="cursor-pointer bg-white border border-slate-300 hover:border-slate-400 p-3 rounded-lg flex flex-col items-center justify-center gap-1.5 text-center transition-colors shadow-xs">
        <Upload size={18} className="text-slate-500" />
        <span className="text-xs font-semibold text-slate-700 truncate max-w-[200px]">
          {sampleDocFile ? sampleDocFile.name : 'Subir Certificado Muestra'}
        </span>
        <input type="file" accept="image/*,.pdf" onChange={handleSampleDocUpload} className="hidden" />
      </label>

      {sampleDocFile && (
        <button
          onClick={handleDownloadBackendPreview}
          disabled={isDownloadingPreview}
          className="flex items-center justify-center gap-2 w-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold py-2.5 rounded-lg transition-colors shadow-sm disabled:opacity-50"
        >
          {isDownloadingPreview ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Download size={16} />
          )}
          Descargar Prueba Backend
        </button>
      )}
    </div>
  </div>
)}
        </div>
      </div>
    </div>
  );
}

export default SelloManagementDashboard;
