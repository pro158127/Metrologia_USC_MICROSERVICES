import test from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { autorizarDocumento, validarArchivoSubidoPorUsuario } from '../src/services/documento-acceso.service.js';

const solicitud = (id: number, permisos: Record<string, Record<string, boolean>> = {}) =>
  ({ user: { sub: String(id), user: { permissions: { permisos } } } }) as unknown as FastifyRequest;
const documento = (cambios: object = {}) => ({
  RUTA_URL: 'documentos/prueba.pdf', ID_COTIZACION_FK: null, ID_ORDEN_TRABAJO_FK: null,
  ID_RECEPCION_FK: null, ID_PLANTILLA_FK: null, ordenPagoId: null,
  clientes: null, facturas: null, sellos: [], version_plantillas: [], certificado: null, ...cambios,
});
const base = (actuales: object[] = [], versiones: object[] = [], sello: object | null = null, trabajo: object | null = null) => ({
  documentos: { findMany: async () => actuales },
  version_documentos: { findMany: async () => versiones.map((documentos) => ({ documentos })) },
  plantillas_sellos: { findFirst: async () => sello },
  quote: { findUnique: async () => trabajo },
}) as unknown as PrismaClient;
const denegado = (e: unknown) => (e as { statusCode?: number }).statusCode === 403;

test('cada documento y versión exige permiso de su módulo', async () => {
  const cot = documento({ ID_COTIZACION_FK: 1 });
  await autorizarDocumento(base([cot]), solicitud(1, { cotizaciones: { consultar: true } }), cot.RUTA_URL);
  await assert.rejects(() => autorizarDocumento(base([cot]), solicitud(1, { clientes: { consultar: true } }), cot.RUTA_URL), denegado);
  await autorizarDocumento(base([], [cot]), solicitud(1, { cotizaciones: { consultar: true } }), 'version/anterior.xlsx');
  await assert.rejects(() => autorizarDocumento(base(), solicitud(1), 'otro.pdf'), denegado);
  await assert.rejects(() => autorizarDocumento(base(), solicitud(1), '../otro.pdf'), denegado);
});

test('certificados distinguen técnico asignado, revisor y documento final', async () => {
  const cert = documento({ RUTA_URL: 'certificados-generados/123/CERT-1.pdf', certificado: {
    ESTADO_REVISION: 'APROBADO', CODIGO_CERTIFICADO: 'CERT-1', REVISADO_AT: null, calibraciones: {
    ID_TECNICO_FK: 7, recepcion_equipo_detalles: { ID_UNIDAD_FK: 'u', ITEM: 1,
      recepciones_equipo: { ordenes_trabajo: { orden_trabajo_detalles: [
        { ID_UNIDAD_FK: 'u', ITEM: 1, TIPO_SERVICIO: 'ACREDITADO' },
      ] } } },
  } } });
  const db = base([cert]);
  await autorizarDocumento(db, solicitud(7, { calibracion_e_informes: { adjuntar_pdf: true } }), cert.RUTA_URL);
  await assert.rejects(() => autorizarDocumento(db, solicitud(8, { calibracion_e_informes: { adjuntar_pdf: true } }), cert.RUTA_URL), denegado);
  await assert.rejects(() => autorizarDocumento(db, solicitud(7, { revision: { revisar_aprobar_acreditados: true } }), cert.RUTA_URL), denegado);
  await autorizarDocumento(db, solicitud(8, { revision: { revisar_aprobar_acreditados: true } }), cert.RUTA_URL);
  const entrega = solicitud(9, { entrega_y_envio: { previsualizar_antes_de_envio: true } });
  await autorizarDocumento(db, entrega, cert.RUTA_URL);
  await assert.rejects(() => autorizarDocumento(base([], [cert]), entrega, 'version/original.pdf'), denegado);
});

test('cargas y pruebas de plantilla quedan restringidas al solicitante', async () => {
  const propia = 'documentos/usuario-5/uuid_archivo.pdf';
  await autorizarDocumento(base(), solicitud(5), propia);
  await assert.rejects(() => autorizarDocumento(base(), solicitud(6), propia), denegado);
  assert.throws(() => validarArchivoSubidoPorUsuario(solicitud(6), propia), denegado);
  const id = '00000000-0000-4000-8000-000000000001';
  const key = `cotizaciones_generadas/test_${id}.pdf`;
  const db = base([], [], null, { status: 'COMPLETED', data: { tipoEntrada: 'test', solicitante: 5, url_pdf: key } });
  const permiso = { administracion: { configurar_plantillas_documentos: true } };
  await autorizarDocumento(db, solicitud(5, permiso), key);
  await assert.rejects(() => autorizarDocumento(db, solicitud(6, permiso), key), denegado);
});
