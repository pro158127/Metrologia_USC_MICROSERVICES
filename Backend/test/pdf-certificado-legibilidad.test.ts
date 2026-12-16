import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, rgb, PDFArray, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { composeCertificate } from '../src/services/pdf-stamper.service.js';

test('la composición coloca el contenido técnico sobre el área reservada y replica la plantilla', async () => {
  const plantilla = await PDFDocument.create();
  const fondo = plantilla.addPage([300, 400]);
  fondo.drawRectangle({ x: 0, y: 0, width: 300, height: 400, color: rgb(0.3, 0.3, 0.3) });
  const tecnico = await PDFDocument.create();
  const fuente = await tecnico.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) {
    const pagina = tecnico.addPage([200, 300]);
    pagina.drawText(`Medición ${i + 1}`.replace('ó', 'o'), { x: 10, y: 270, font: fuente, size: 12 });
  }
  const base = { templateBytes: await plantilla.save(), documentBytes: await tecnico.save(),
    layout: { documentArea: { x: 10, y: 10, width: 80, height: 75 }, watermarkAreas: [] } };
  const resultado = await composeCertificate(base);
  assert.equal(resultado.pageCount, 2);
  const salida = await PDFDocument.load(resultado.bytes);
  for (const pagina of salida.getPages()) {
    const contents = pagina.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => salida.context.lookup(r)) : [contents];
    const comandos = streams.filter((s): s is PDFRawStream => s instanceof PDFRawStream)
      .map((s) => Buffer.from(decodePDFRawStream(s).decode()).toString('latin1')).join('\n');
    const fondoBlanco = comandos.lastIndexOf('1 1 1 rg');
    assert.ok(fondoBlanco >= 0, comandos);
    assert.ok(comandos.lastIndexOf(' Do') > fondoBlanco, comandos);
  }
  await assert.rejects(() => composeCertificate({ ...base, layout: {
    documentArea: { x: 80, y: 0, width: 30, height: 100 }, watermarkAreas: [],
  } }), /dentro de la página/);
});
