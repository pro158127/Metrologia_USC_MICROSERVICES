import ExcelJS from 'exceljs';
import JSZip from 'jszip';

const ERROR_DIBUJO_EXCELJS = /reading ['"]anchors['"]|reading anchors/i;

/**
 * Carga un libro para extraer celdas de importación OT.
 * Si ExcelJS falla al reconciliar dibujos escritos por OpenPyXL/LibreOffice,
 * reintenta una copia temporal sin dibujos: imágenes y formas no participan
 * en la lectura de datos tabulares y el archivo original no se modifica.
 */
export async function leerLibroParaImportarOT(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as any);
    return workbook;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!ERROR_DIBUJO_EXCELJS.test(message)) throw error;
  }

  const normalizado = await eliminarDibujosParaLecturaTabular(buffer);
  const retry = new ExcelJS.Workbook();
  try {
    await retry.xlsx.load(normalizado as any);
    return retry;
  } catch (error) {
    throw new Error(
      'No se pudo leer la plantilla de Excel. Vuelva a guardarla como .xlsx o descargue una copia nueva de la plantilla de importación.',
      { cause: error },
    );
  }
}

async function eliminarDibujosParaLecturaTabular(buffer: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buffer);
  const rutas = Object.keys(zip.files);

  for (const ruta of rutas) {
    if (/^xl\/drawings\//.test(ruta)) {
      zip.remove(ruta);
      continue;
    }

    if (/^xl\/worksheets\/sheet\d+\.xml$/.test(ruta)) {
      const xml = await zip.file(ruta)!.async('string');
      const sinReferencias = xml.replace(
        /<(?:(?:[A-Za-z_][\w.-]*):)?drawing\b[^>]*\/>/g,
        '',
      );
      zip.file(ruta, sinReferencias);
      continue;
    }

    if (/^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/.test(ruta)) {
      const xml = await zip.file(ruta)!.async('string');
      const sinRelaciones = xml.replace(/<Relationship\b[^>]*\/>/g, (relacion) =>
        /\bType=["'][^"']*\/drawing["']/.test(relacion) ? '' : relacion,
      );
      zip.file(ruta, sinRelaciones);
      continue;
    }

    if (ruta === '[Content_Types].xml') {
      const xml = await zip.file(ruta)!.async('string');
      const sinTipos = xml.replace(/<Override\b[^>]*\/>/g, (override) =>
        /\bPartName=["']\/xl\/drawings\//.test(override) ? '' : override,
      );
      zip.file(ruta, sinTipos);
    }
  }

  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 3 },
  });
}
