import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { leerLibroParaImportarOT } from '../src/lib/xlsx-import-reader.js';
import { validarArchivo, FORMATO_XLSX } from '../src/lib/validar-archivo.js';
import { composeCertificate } from '../src/services/pdf-stamper.service.js';
import { generarFacturaPdf } from '../src/services/factura-pdf.service.js';

const raiz = resolve(process.cwd(), '..');

test('formatos USC disponibles: lectura de los tres Excel modificados', async () => {
  const nombres = [
    'Formato_de_cotización_R-CM003_V9.xlsx',
    'R-CM005_orden_de_trabajo_actualizado_v3.xlsx',
    'rcm010recepciondeequipos.xlsx',
  ];
  for (const nombre of nombres) {
    const bytes = await readFile(resolve(raiz, 'formatos y modificaciones/Modificaciones', nombre));
    assert.equal(await validarArchivo(bytes, FORMATO_XLSX, nombre, [FORMATO_XLSX]), FORMATO_XLSX);
    const libro = await leerLibroParaImportarOT(bytes);
    assert.ok(libro.worksheets.some((hoja) => hoja.actualRowCount > 0), nombre);
  }
});

test('sello USC y logo real en certificados y factura de prueba', async () => {
  const sello = await readFile(resolve(raiz, 'Sellos/19440 B.pdf'));
  const tecnico = await PDFDocument.create();
  const fuente = await tecnico.embedFont(StandardFonts.Helvetica);
  tecnico.addPage([500, 700]).drawText('Medicion QA 123', { x: 20, y: 650, font: fuente });
  const compuesto = await composeCertificate({ templateBytes: sello, documentBytes: await tecnico.save(),
    layout: { documentArea: { x: 8, y: 20, width: 84, height: 65 }, watermarkAreas: [] } });
  assert.ok((await PDFDocument.load(compuesto.bytes)).getPageCount() >= 1);
  const factura = await generarFacturaPdf({ numero: 'FAC-QA-001', fecha: new Date('2026-12-16T12:00:00Z'),
    estado: 'EMITIDA', cliente: 'Cliente de prueba', nit: 'QA-001', direccion: 'Calle 1', ciudad: 'Cali',
    correo: 'cliente@qa.invalid', cotizacion: 'COT-QA', orden: 'OT-QA', valor: 1000, observacion: null,
    detalle: { lineas: [{ descripcion: 'Instrumento QA', magnitud: 'Masa', servicio: 'Calibración',
      cantidad: 2, unitario: 500, total: 1000 }], subtotal: 1000, viaticos: 0, descuento: 0 } });
  const pdf = await PDFDocument.load(factura);
  assert.ok(pdf.getPageCount() >= 1);
  assert.ok(factura.length > 5000);
});
