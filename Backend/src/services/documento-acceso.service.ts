import type { FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../lib/errors.js';
import { hasPermission } from '../lib/permissions.js';
import { esAcreditado } from './acreditacion.service.js';
import { esPdfSelladoVigente } from './documento-generado.service.js';

const seleccionar = {
  ID_DOCUMENTO: true, RUTA_URL: true, ID_COTIZACION_FK: true, ID_ORDEN_TRABAJO_FK: true,
  ID_RECEPCION_FK: true, ID_PLANTILLA_FK: true, ordenPagoId: true,
  clientes: { select: { ID_CLIENTE: true } },
  facturas: { select: { ID_FACTURA: true } },
  sellos: { select: { ID_SELLO: true } },
  version_plantillas: { select: { ID_VERSION_PLANTILLA: true } },
  certificado: { select: { ESTADO_REVISION: true, CODIGO_CERTIFICADO: true, REVISADO_AT: true, calibraciones: { select: {
    ID_TECNICO_FK: true, recepcion_equipo_detalles: { select: { ID_UNIDAD_FK: true, ITEM: true,
      recepciones_equipo: { select: { ordenes_trabajo: { select: {
        orden_trabajo_detalles: { select: { ID_UNIDAD_FK: true, ITEM: true, TIPO_SERVICIO: true } },
      } } } },
    } },
  } } } },
} as const;

type Documento = {
  RUTA_URL: string;
  ID_COTIZACION_FK: number | null; ID_ORDEN_TRABAJO_FK: number | null;
  ID_RECEPCION_FK: number | null; ID_PLANTILLA_FK: number | null; ordenPagoId: number | null;
  clientes: unknown; facturas: unknown; sellos: unknown[]; version_plantillas: unknown[];
  certificado: { ESTADO_REVISION: string; CODIGO_CERTIFICADO: string; REVISADO_AT: Date | null; calibraciones: {
    ID_TECNICO_FK: number; recepcion_equipo_detalles: { ID_UNIDAD_FK: string | null; ITEM: number | null;
      recepciones_equipo: { ordenes_trabajo: { orden_trabajo_detalles: Array<{
        ID_UNIDAD_FK: string | null; ITEM: number | null; TIPO_SERVICIO: string;
      }> } | null };
    };
  } } | null;
};

function permiteDocumento(request: FastifyRequest, doc: Documento, key: string): boolean {
  const puede = (modulo: string, accion: string) => hasPermission(request, modulo, accion);
  if (doc.certificado) {
    const cal = doc.certificado.calibraciones;
    const unidad = cal.recepcion_equipo_detalles;
    const detalles = unidad.recepciones_equipo.ordenes_trabajo?.orden_trabajo_detalles ?? [];
    const porItem = detalles.filter((d) => d.ITEM != null && d.ITEM === unidad.ITEM &&
      (!d.ID_UNIDAD_FK || !unidad.ID_UNIDAD_FK));
    const servicio = (detalles.find((d) => unidad.ID_UNIDAD_FK && d.ID_UNIDAD_FK === unidad.ID_UNIDAD_FK) ??
      (porItem.length === 1 ? porItem[0] : undefined))?.TIPO_SERVICIO;
    const revision = servicio
      ? puede('revision', esAcreditado(servicio) ? 'revisar_aprobar_acreditados' : 'revisar_aprobar_no_acreditados')
      : false;
    return (cal.ID_TECNICO_FK === Number(request.user?.sub) && puede('calibracion_e_informes', 'adjuntar_pdf')) ||
      (cal.ID_TECNICO_FK !== Number(request.user?.sub) && revision) ||
      (doc.certificado.ESTADO_REVISION === 'APROBADO' && key === doc.RUTA_URL &&
        esPdfSelladoVigente({ rutaUrl: key, createdAt: null }, doc.certificado.CODIGO_CERTIFICADO, doc.certificado.REVISADO_AT) &&
        (puede('entrega_y_envio', 'previsualizar_antes_de_envio') || puede('entrega_y_envio', 'enviar_certificados_lotes') ||
         puede('reportes_y_consolidados', 'generar_consolidado_ventas')));
  }
  if (doc.facturas || doc.ordenPagoId) return puede('facturas', 'consultar') ||
    puede('reportes_y_consolidados', 'generar_consolidado_ventas') ||
    puede('entrega_y_envio', 'previsualizar_antes_de_envio') || puede('entrega_y_envio', 'enviar_certificados_lotes');
  if (doc.clientes) return puede('clientes', 'consultar') || puede('clientes', 'crear_editar');
  if (doc.sellos.length) return puede('firma_sello_y_certificacion', 'configurar_sello_logo_plantilla');
  if (doc.version_plantillas.length || doc.ID_PLANTILLA_FK) return puede('administracion', 'configurar_plantillas_documentos');
  if (doc.ID_RECEPCION_FK) return puede('recepcion_de_equipos', 'registrar') || puede('recepcion_de_equipos', 'generar_acta');
  if (doc.ID_ORDEN_TRABAJO_FK) return puede('ordenes_de_trabajo', 'ver_listado');
  if (doc.ID_COTIZACION_FK) return puede('cotizaciones', 'consultar') || puede('cotizaciones', 'crear_editar');
  return false;
}

/** Resuelve también las versiones históricas y el Excel asociado al PDF. */
export async function autorizarDocumento(prisma: PrismaClient, request: FastifyRequest, key: string): Promise<void> {
  if (!key || key.length > 1024 || key.includes('..') || /[\u0000-\u001f]/.test(key)) {
    throw new AppError(403, 'No tienes permiso para ver este archivo.');
  }
  const [actuales, versiones, sello] = await Promise.all([
    prisma.documentos.findMany({ where: { RUTA_URL: key }, select: seleccionar }),
    prisma.version_documentos.findMany({
      where: { OR: [{ RUTA_URL: key }, { content_json: { path: ['excel'], equals: key } },
        { content_json: { path: ['pdf'], equals: key } }] },
      select: { documentos: { select: seleccionar } },
    }),
    prisma.plantillas_sellos.findFirst({ where: { TEMPLATE_PDF_KEY: key }, select: { ID_PLANTILLA_SELLO: true } }),
  ]);
  if ([...actuales, ...versiones.map((v) => v.documentos)].some((doc) => permiteDocumento(request, doc, key))) return;
  if (sello && hasPermission(request, 'firma_sello_y_certificacion', 'configurar_sello_logo_plantilla')) return;
  // Los archivos de prueba del mapeador pertenecen a quien solicitó la generación.
  const prueba = key.match(/^(?:[^/]+\/)*test_([0-9a-f-]{36})\.(?:pdf|xlsx)$/i);
  if (prueba && hasPermission(request, 'administracion', 'configurar_plantillas_documentos')) {
    const trabajo = await prisma.quote.findUnique({ where: { id: prueba[1] }, select: { status: true, data: true } });
    const datos = trabajo?.data as { solicitante?: number; tipoEntrada?: string; url_pdf?: string; excel?: string } | null;
    if (trabajo?.status === 'COMPLETED' && datos?.tipoEntrada === 'test' &&
        datos.solicitante === Number(request.user?.sub) && (datos.url_pdf === key || datos.excel === key)) return;
  }
  // Un archivo recién subido puede previsualizarse por su autor antes de vincularlo.
  if (!actuales.length && !versiones.length && key.startsWith(`documentos/usuario-${Number(request.user?.sub)}/`)) return;
  const idUsuario = Number(request.user?.sub);
  if (!actuales.length && !versiones.length && Number.isSafeInteger(idUsuario) && idUsuario > 0) {
    if (key.startsWith(`stamped-documents/usuario-${idUsuario}/`) &&
        (hasPermission(request, 'firma_sello_y_certificacion', 'firmar_sellar_acreditados') ||
         hasPermission(request, 'firma_sello_y_certificacion', 'firmar_sellar_no_acreditados'))) return;
    if (key.startsWith(`certificados-generados/usuario-${idUsuario}/`) &&
        hasPermission(request, 'administracion', 'configurar_plantillas_documentos')) return;
  }
  throw new AppError(403, 'No tienes permiso para ver este archivo.');
}

/** Solo se pueden vincular archivos cargados por la sesión que realiza la operación. */
export function validarArchivoSubidoPorUsuario(request: FastifyRequest, key: string): void {
  const id = Number(request.user?.sub);
  if (!Number.isSafeInteger(id) || id <= 0 ||
      !key.startsWith(`documentos/usuario-${id}/`) || key.includes('..') || /[\u0000-\u001f]/.test(key)) {
    throw new AppError(403, 'Adjunta un archivo nuevo desde tu sesión.');
  }
}
