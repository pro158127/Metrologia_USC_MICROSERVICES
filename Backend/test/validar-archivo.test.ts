import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { PDFDocument } from 'pdf-lib';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import { utils as xlsUtils, write as escribirXls } from 'xlsx';
import { FORMATOS_DOCUMENTO, FORMATO_XLS, FORMATO_XLSX, validarArchivo } from '../src/lib/validar-archivo.js';
import { AppError } from '../src/lib/errors.js';
import errores from '../src/plugins/error-handler.js';

test('contenido real de PDF, imágenes y XLSX y rechazo de archivos inválidos', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const pdfBytes = Buffer.from(await pdf.save());
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
  const jpeg = await sharp(png).jpeg().toBuffer();
  const libro = new ExcelJS.Workbook();
  libro.addWorksheet('Datos').getCell('A1').value = 'QA';
  const xlsx = Buffer.from(await libro.xlsx.writeBuffer());
  const libroXls = xlsUtils.book_new();
  xlsUtils.book_append_sheet(libroXls, xlsUtils.aoa_to_sheet([['QA']]), 'Datos');
  const xls = Buffer.from(escribirXls(libroXls, { type: 'buffer', bookType: 'biff8' }));
  const permitidos = [...FORMATOS_DOCUMENTO, FORMATO_XLSX, FORMATO_XLS];
  for (const [bytes, mime, nombre] of [
    [pdfBytes, 'application/pdf', 'qa.pdf'], [png, 'image/png', 'qa.png'],
    [jpeg, 'image/jpg', 'qa.jpg'], [xlsx, 'application/octet-stream', 'qa.xlsx'],
    [xls, FORMATO_XLS, 'qa.xls'],
  ] as const) {
    assert.ok(await validarArchivo(bytes, mime, nombre, permitidos));
  }
  const error = (status: number) => (e: unknown) => e instanceof AppError && e.statusCode === status;
  for (const [bytes, mime, nombre] of [
    [Buffer.from('%PDF-1.7\ncorrupto'), 'application/pdf', 'm.pdf'],
    [png, 'image/jpeg', 'm.jpg'],
    [Buffer.from('no es excel'), FORMATO_XLSX, 'm.xlsx'],
    [xls.subarray(0, 16), FORMATO_XLS, 'm.xls'],
    [Buffer.alloc(0), 'application/pdf', 'm.pdf'],
  ] as const) await assert.rejects(validarArchivo(bytes, mime, nombre, permitidos), error(400));
  await assert.rejects(validarArchivo(pdfBytes, 'text/plain', 'm.txt', permitidos), error(415));
});

test('formularios rechazan contenido falso, tipos y límite multipart antes de almacenar', async () => {
  process.env.OBJECT_STORAGE_ACCESS_KEY ??= 'qa-only';
  process.env.OBJECT_STORAGE_SECRET_KEY ??= 'qa-only-secret';
  process.env.OBJECT_STORAGE_BUCKET_NAME ??= 'qa-docs';
  const [{ default: pdfRoutes }, { default: documentosRoutes }] = await Promise.all([
    import('../src/routes/pdfRoutes.routes.js'), import('../src/routes/documentos.routes.js'),
  ]);
  const app = Fastify();
  app.decorate('authenticate', async () => {});
  await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024 } });
  await app.register(errores);
  await app.register(pdfRoutes);
  await app.register(documentosRoutes);
  const enviar = (url: string, mime: string, contenido: Buffer) => {
    const boundary = 'qa-boundary';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="qa.pdf"\r\nContent-Type: ${mime}\r\n\r\n`),
      contenido, Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return app.inject({ method: 'POST', url, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
  };
  try {
    for (const url of ['/api/v1/pdf/upload', '/api/v1/documentos/upload']) {
      assert.equal((await enviar(url, 'application/pdf', Buffer.from('falso'))).statusCode, 400);
      assert.equal((await enviar(url, 'text/plain', Buffer.from('falso'))).statusCode, 415);
      assert.equal((await enviar(url, 'application/pdf', Buffer.alloc(15 * 1024 * 1024 + 1))).statusCode, 413);
    }
  } finally { await app.close(); }
});
