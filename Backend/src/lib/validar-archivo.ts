import { extname } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import sharp from 'sharp';
import { AppError } from './errors.js';
import { leerLibroParaImportarOT } from './xlsx-import-reader.js';

const formatos: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
};

/** Comprueba el contenido antes de guardarlo o enviarlo a un procesador. */
export async function validarArchivo(
  buffer: Buffer, mime: string, nombre: string, permitidos: readonly string[],
): Promise<string> {
  const declarado = mime === 'image/jpg' ? 'image/jpeg'
    : mime === 'application/wps-office.xlsx' ? formatos['.xlsx']
    : mime === 'application/octet-stream' ? formatos[extname(nombre).toLowerCase()]
    : mime;
  if (!declarado || !permitidos.includes(declarado)) {
    throw new AppError(415, 'Tipo de archivo no permitido para este formulario.');
  }
  if (!buffer.length) throw new AppError(400, 'El archivo está vacío.');
  try {
    if (declarado === 'application/pdf') {
      if (!buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error();
      const pdf = await PDFDocument.load(buffer, { updateMetadata: false });
      if (!pdf.getPageCount()) throw new Error();
    } else if (declarado === 'image/png' || declarado === 'image/jpeg') {
      const imagen = sharp(buffer, { limitInputPixels: 40_000_000, failOn: 'error' });
      const datos = await imagen.metadata();
      if (datos.format !== (declarado === 'image/png' ? 'png' : 'jpeg')) throw new Error();
      await imagen.stats();
    } else if (declarado === formatos['.xlsx']) {
      const zip = await JSZip.loadAsync(buffer);
      const entradas = Object.values(zip.files);
      const bytesDescomprimidos = entradas.reduce((total, entrada) =>
        total + Number((entrada as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
      if (entradas.length > 10_000 || bytesDescomprimidos > 100 * 1024 * 1024 ||
        !zip.file('[Content_Types].xml') || !zip.file('xl/workbook.xml') ||
        !Object.keys(zip.files).some((ruta) => /^xl\/worksheets\/[^/]+\.xml$/.test(ruta))) throw new Error();
      const libro = await leerLibroParaImportarOT(buffer);
      if (!libro.worksheets.length) throw new Error();
    } else if (declarado === formatos['.xls']) {
      if (!buffer.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) throw new Error();
      const { read: leerXls } = await import('xlsx');
      const libro = leerXls(buffer, { type: 'buffer', bookSheets: true });
      if (!libro.SheetNames?.length) throw new Error();
    }
  } catch {
    throw new AppError(400, 'El archivo está dañado o su contenido no corresponde al tipo indicado.');
  }
  return declarado;
}

export const FORMATOS_DOCUMENTO = [
  'application/pdf', 'image/png', 'image/jpeg',
] as const;
export const FORMATO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const FORMATO_XLS = 'application/vnd.ms-excel';
