"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { ChevronLeft, ChevronRight, LoaderCircle } from "lucide-react";

type PdfPreviewProps = {
  url: string;
  title: string;
  className?: string;
};

/** Renderiza PDF.js en canvas para evitar depender del visor PDF nativo del navegador. */
export default function PdfPreview({ url, title, className = "" }: PdfPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const [documento, setDocumento] = useState<PDFDocumentProxy | null>(null);
  const [pagina, setPagina] = useState(1);
  const [ancho, setAncho] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let activo = true;
    let destruirDocumento: (() => Promise<void>) | null = null;
    setCargando(true);
    setError(null);
    setDocumento(null);
    setPagina(1);

    void import("pdfjs-dist").then(async (pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = "/generated/pdf.worker.min.mjs";
      const loadingTask = pdfjs.getDocument({ url, withCredentials: true });
      destruirDocumento = () => loadingTask.destroy();
      const docCargado = await loadingTask.promise;
      if (!activo) {
        await loadingTask.destroy();
        return;
      }
      setDocumento(docCargado);
      setCargando(false);
    }).catch((cause: unknown) => {
      if (!activo) return;
      setError(cause instanceof Error ? cause.message : "No se pudo abrir el PDF.");
      setCargando(false);
    });

    return () => {
      activo = false;
      renderTaskRef.current?.cancel();
      if (destruirDocumento) void destruirDocumento();
    };
  }, [url]);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setAncho(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!documento || !canvasRef.current || ancho <= 0) return;
    let activo = true;
    renderTaskRef.current?.cancel();

    void documento.getPage(pagina).then((pdfPagina) => {
      if (!activo || !canvasRef.current) return;
      const escalaBase = 1.5;
      const vistaBase = pdfPagina.getViewport({ scale: escalaBase });
      const escala = Math.min(escalaBase, (ancho - 32) / vistaBase.width);
      const vista = pdfPagina.getViewport({ scale: Math.max(0.5, escala) });
      const canvas = canvasRef.current;
      const contexto = canvas?.getContext("2d");
      if (!canvas || !contexto) return;
      canvas.width = Math.ceil(vista.width);
      canvas.height = Math.ceil(vista.height);
      renderTaskRef.current = pdfPagina.render({ canvas, canvasContext: contexto, viewport: vista });
      return renderTaskRef.current.promise;
    }).catch((cause: unknown) => {
      if (activo && !(cause instanceof Error && cause.name === "RenderingCancelledException")) {
        setError(cause instanceof Error ? cause.message : "No se pudo mostrar esta página.");
      }
    });

    return () => {
      activo = false;
      renderTaskRef.current?.cancel();
    };
  }, [documento, pagina, ancho]);

  return (
    <section className={`flex h-full min-h-0 flex-col ${className}`} aria-label={`Vista previa: ${title}`}>
      {documento && (
        <nav className="flex shrink-0 items-center justify-center gap-3 border-b border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
          <button
            type="button"
            onClick={() => setPagina((actual) => Math.max(1, actual - 1))}
            disabled={pagina <= 1}
            aria-label="Página anterior"
            className="rounded p-1 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft size={16} />
          </button>
          <span>Página {pagina} de {documento.numPages}</span>
          <button
            type="button"
            onClick={() => setPagina((actual) => Math.min(documento.numPages, actual + 1))}
            disabled={pagina >= documento.numPages}
            aria-label="Página siguiente"
            className="rounded p-1 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight size={16} />
          </button>
        </nav>
      )}
      <div ref={containerRef} className="flex min-h-0 flex-1 items-start justify-center overflow-auto bg-slate-200 p-4">
        {cargando ? (
          <div className="flex items-center gap-2 py-8 text-xs text-slate-600"><LoaderCircle className="animate-spin" size={16} /> Cargando PDF…</div>
        ) : error ? (
          <p role="alert" className="py-8 text-xs text-rose-700">No se pudo mostrar el archivo: {error}</p>
        ) : (
          <canvas ref={canvasRef} aria-label={`${title}, página ${pagina}`} className="max-w-full bg-white shadow-md" />
        )}
      </div>
    </section>
  );
}
