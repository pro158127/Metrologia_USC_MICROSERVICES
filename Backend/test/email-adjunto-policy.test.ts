import test from 'node:test';
import assert from 'node:assert/strict';
import { adjuntosPaqueteCertificados, requiereAdjuntoCorreo } from '../src/services/email-delivery.service.js';

test('el aviso de rechazo por instrumento no calibrable puede enviarse sin adjuntos', () => {
  assert.equal(requiereAdjuntoCorreo('cotizaciones', 'rechazo_no_calibrable', []), false);
});

test('los correos documentales de cotización y OT siguen exigiendo su archivo', () => {
  assert.equal(requiereAdjuntoCorreo('cotizaciones', 'crear_cotizacion', []), true);
  assert.equal(requiereAdjuntoCorreo('ordenes_trabajo', 'actualizacion_ordenes', []), true);
  assert.equal(requiereAdjuntoCorreo('cotizaciones', 'crear_cotizacion', ['cotizaciones/COT-1.pdf']), false);
});

test('el paquete de certificados incluye certificado, comprobante y factura, sin duplicados ni rutas vacías', () => {
  assert.deepEqual(
    adjuntosPaqueteCertificados(
      ['certificados/CERT-1.pdf', null],
      ['comprobantes/REC-1.pdf', 'certificados/CERT-1.pdf'],
      'facturas/FAC-1.pdf',
    ),
    ['certificados/CERT-1.pdf', 'comprobantes/REC-1.pdf', 'facturas/FAC-1.pdf'],
  );
});
