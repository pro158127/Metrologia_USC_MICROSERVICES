import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { leerLibroParaImportarOT } from '../src/lib/xlsx-import-reader.js';

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pL8AAAAASUVORK5CYII=';

async function libroConImagen(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('O.TRABAJO');
  worksheet.getCell('A1').value = 'OT de prueba';
  worksheet.getCell('B2').value = 123;
  const imageId = workbook.addImage({ base64: PNG_1PX, extension: 'png' });
  worksheet.addImage(imageId, 'D1:E3');
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

test('preserva un XLSX estándar con imagen de plantilla', async () => {
  const buffer = await libroConImagen();
  const workbook = await leerLibroParaImportarOT(buffer);
  const worksheet = workbook.getWorksheet('O.TRABAJO');

  assert.equal(worksheet?.getCell('A1').value, 'OT de prueba');
  assert.equal(worksheet?.getCell('B2').value, 123);
  assert.equal(worksheet?.getImages().length, 1);
});

test('recupera XLSX con dibujos sin prefijo de namespace (OpenPyXL) preservando celdas', async () => {
  const zip = await JSZip.loadAsync(await libroConImagen());
  const drawing = zip.file('xl/drawings/drawing1.xml');
  assert.ok(drawing, 'el fixture debe incluir el dibujo generado por ExcelJS');
  const xml = await drawing.async('string');
  const sinPrefijo = xml.replaceAll('xdr:', '');
  zip.file('xl/drawings/drawing1.xml', sinPrefijo);
  const malformed = await zip.generateAsync({ type: 'nodebuffer' });

  const workbook = await leerLibroParaImportarOT(malformed);
  const worksheet = workbook.getWorksheet('O.TRABAJO');

  assert.equal(worksheet?.getCell('A1').value, 'OT de prueba');
  assert.equal(worksheet?.getCell('B2').value, 123);
  assert.equal(worksheet?.getImages().length, 0, 'el dibujo inválido se omite de la copia usada para leer datos');
});
