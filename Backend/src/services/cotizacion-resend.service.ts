export interface DocumentoCotizacionConVersiones {
  RUTA_URL: string;
  CREATED_AT: Date;
  version_documentos: Array<{
    RUTA_URL: string;
    CREATED_AT: Date;
    VERSION: number;
  }>;
}

export interface DocumentoOTConVersiones {
  version_documentos: Array<{
    RUTA_URL: string;
    CREATED_AT: Date;
    VERSION: number;
    content_json: unknown;
  }>;
}

interface PdfCotizacionCandidato {
  ruta: string;
  creadoAt: Date;
  version: number;
}

function esPdfDeCotizacion(ruta: string, codigo: string): boolean {
  const nombre = ruta.split(/[?#]/, 1)[0]?.split('/').pop() ?? '';
  if (!/\.pdf$/i.test(nombre) || ruta.split(/[?#]/, 1)[0]?.split('/').some((segment) => /^test(?:_|$)/i.test(segment))) return false;
  if (ruta.startsWith('cotizaciones_generadas/')) return true;
  const raiz = codigo.toUpperCase().match(/^([A-Z]+-\d{2}-\d{4,})[A-Z]$/)?.[1];
  const raizArchivo = nombre.toUpperCase().match(/^([A-Z]+-\d{2}-\d{4,})[A-Z]\.PDF$/)?.[1];
  return raiz != null && raiz === raizArchivo;
}

/** Devuelve el PDF vigente solo si corresponde a la última edición de la cotización. */
export function seleccionarPdfCotizacionVigente(
  codigo: string,
  actualizadaAt: Date,
  documentos: DocumentoCotizacionConVersiones[],
): string | null {
  const nombreEsperado = `${codigo}.pdf`.toUpperCase();
  const candidatos: PdfCotizacionCandidato[] = [];

  for (const documento of documentos) {
    for (const version of documento.version_documentos) {
      const nombre = version.RUTA_URL.split(/[?#]/, 1)[0]?.split('/').pop() ?? '';
      if (nombre.toUpperCase() === nombreEsperado && esPdfDeCotizacion(version.RUTA_URL, codigo)) {
        candidatos.push({ ruta: version.RUTA_URL, creadoAt: version.CREATED_AT, version: version.VERSION });
      }
    }
    if (!documento.version_documentos.some((version) => version.RUTA_URL === documento.RUTA_URL)) {
      const nombre = documento.RUTA_URL.split(/[?#]/, 1)[0]?.split('/').pop() ?? '';
      if (nombre.toUpperCase() === nombreEsperado && esPdfDeCotizacion(documento.RUTA_URL, codigo)) {
        candidatos.push({ ruta: documento.RUTA_URL, creadoAt: documento.CREATED_AT, version: 1 });
      }
    }
  }

  const vigente = candidatos.sort((a, b) =>
    b.creadoAt.getTime() - a.creadoAt.getTime() || b.version - a.version
  )[0];
  return vigente && vigente.creadoAt >= actualizadaAt ? vigente.ruta : null;
}

/** Usa el Excel publicado junto al PDF que corresponde al código OT actual. */
export function seleccionarExcelOTVigente(
  codigo: string,
  documentos: DocumentoOTConVersiones[],
): string | null {
  const nombrePdfEsperado = `${codigo}.pdf`.toUpperCase();
  const candidatos: PdfCotizacionCandidato[] = [];

  for (const documento of documentos) {
    for (const version of documento.version_documentos) {
      const nombrePdf = version.RUTA_URL.split(/[?#]/, 1)[0]?.split('/').pop() ?? '';
      if (nombrePdf.toUpperCase() !== nombrePdfEsperado ||
          !version.RUTA_URL.startsWith('ordenes_trabajo_generadas/') ||
          version.RUTA_URL.split(/[?#]/, 1)[0]?.split('/').some((segment) => /^test(?:_|$)/i.test(segment))) continue;
      let contenido = version.content_json;
      if (typeof contenido === 'string') {
        try { contenido = JSON.parse(contenido) as unknown; } catch { continue; }
      }
      const excel = contenido && typeof contenido === 'object' && 'excel' in contenido
        ? (contenido as { excel?: unknown }).excel : undefined;
      if (typeof excel !== 'string' || !excel.toLowerCase().endsWith('.xlsx') ||
          excel.split('/').some((segment) => /^test(?:_|$)/i.test(segment))) continue;
      candidatos.push({ ruta: excel, creadoAt: version.CREATED_AT, version: version.VERSION });
    }
  }

  return candidatos.sort((a, b) =>
    b.creadoAt.getTime() - a.creadoAt.getTime() || b.version - a.version
  )[0]?.ruta ?? null;
}
