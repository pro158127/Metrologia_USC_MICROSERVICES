import type { Prisma } from '@prisma/client';
import { AppError } from '../lib/errors.js';
import { getEmailQueue } from '../lib/queue/queue.js';
import { correoValido, nuevoIdColaCorreo, registrarCorreoPendiente } from './email-delivery.service.js';
import { registrarBitacora } from './bitacora.service.js';
import { seleccionarExcelOTVigente } from './cotizacion-resend.service.js';
import { registrarGeneracionPendiente } from './generacion-pendiente.service.js';

type Tx = Prisma.TransactionClient;
const tiposOT = ['crear_ot', 'actualizacion_ordenes'];

/** Resuelve la orden visible para el cliente, incluso si se abrió una hija. */
export async function obtenerOTCliente(tx: Tx, id: number, bloquear = false) {
  const origen = await tx.ordenes_trabajo.findUnique({
    where: { ID_ORDEN_TRABAJO: id }, select: { ID_OT_PADRE_FK: true },
  });
  if (!origen) throw new AppError(404, 'Orden de trabajo no encontrada.');
  const idMaestra = origen.ID_OT_PADRE_FK ?? id;
  if (bloquear) await tx.$queryRaw`SELECT "ID_ORDEN_TRABAJO" FROM ordenes_trabajo WHERE "ID_ORDEN_TRABAJO" = ${idMaestra} FOR UPDATE`;
  const ot = await tx.ordenes_trabajo.findUnique({
    where: { ID_ORDEN_TRABAJO: idMaestra },
    select: { ID_ORDEN_TRABAJO: true, ID_OT_PADRE_FK: true, ID_COTIZACION_FK: true, CODIGO_OT: true,
      VIGENTE: true, no_cotizacion: true,
      clientes: { select: { CORREO: true, NOMBRE_CONTACTO: true, RAZON_SOCIAL: true } },
      cotizaciones: { select: { CODIGO_COTIZACION: true } } },
  });
  if (!ot?.VIGENTE || ot.ID_OT_PADRE_FK != null) throw new AppError(409, 'La OT principal ya no está vigente.');
  return ot;
}

export async function historialCorreoOT(tx: Tx, id: number) {
  const ot = await obtenerOTCliente(tx, id);
  const envios = await tx.correo_envios.findMany({
    where: { MODULO: 'ordenes_trabajo', ID_REGISTRO: ot.ID_ORDEN_TRABAJO, TIPO: { in: tiposOT } },
    orderBy: { ID_ENVIO_CORREO: 'desc' }, take: 50,
  });
  const generaciones = await tx.quote.findMany({
    where: { status: { in: ['PENDING', 'PROCESSING', 'FAILED'] }, AND: [
      { data: { path: ['generacion', 'payload', 'id_registro'], equals: ot.ID_ORDEN_TRABAJO } },
      { data: { path: ['generacion', 'payload', 'action'], equals: 'ot_update_instrumentos' } },
    ] },
    orderBy: { createdAt: 'desc' }, take: 50,
  });
  const idsUsuarios = [...new Set(envios.flatMap((e) => e.SOLICITADO_POR == null ? [] : [e.SOLICITADO_POR]))];
  const usuarios = idsUsuarios.length ? await tx.usuarios.findMany({
    where: { ID_USUARIO_AUTO_INCREMENT: { in: idsUsuarios } },
    select: { ID_USUARIO_AUTO_INCREMENT: true, NOMBRE_COMPLETO: true },
  }) : [];
  const nombres = new Map(usuarios.map((u) => [u.ID_USUARIO_AUTO_INCREMENT, u.NOMBRE_COMPLETO]));
  return {
    maestra: { id: ot.ID_ORDEN_TRABAJO, codigo: ot.CODIGO_OT },
    correoCliente: ot.clientes?.CORREO ?? null,
    envios: envios.map((e) => ({
      id: e.ID_ENVIO_CORREO, tipo: e.TIPO, destinatario: e.DESTINATARIO, asunto: e.ASUNTO,
      estado: e.ESTADO, error: e.ULTIMO_ERROR, intentos: e.INTENTOS,
      creadoAt: e.CREATED_AT, enviadoAt: e.ENVIADO_AT,
      solicitadoPor: e.SOLICITADO_POR == null ? null : nombres.get(e.SOLICITADO_POR) ?? `Usuario #${e.SOLICITADO_POR}`,
      codigoOT: (e.CONTEXTO as { numeroOT?: string } | null)?.numeroOT ?? null,
    })),
    generaciones: generaciones.flatMap((g) => {
      const data = g.data as { generacion?: { payload?: { action?: string; codigo_actual?: string } }; recuperacionJob?: string; error?: string } | null;
      return data?.generacion?.payload?.action === 'ot_update_instrumentos' && !data.recuperacionJob
        ? [{ id: g.id, estado: g.status, error: data.error ?? null, codigoOT: data.generacion.payload.codigo_actual ?? null }] : [];
    }),
  };
}

/** Recupera un aviso con el Excel vigente y el correo guardado en Clientes. */
export async function recuperarCorreoOT(
  tx: Tx, id: number, idEnvio: number, modo: 'reintentar' | 'reenviar', confirmar: boolean,
  usuario: number | null, ip: string,
) {
  const ot = await obtenerOTCliente(tx, id, true);
  const envio = await tx.correo_envios.findFirst({
    where: { ID_ENVIO_CORREO: idEnvio, MODULO: 'ordenes_trabajo', ID_REGISTRO: ot.ID_ORDEN_TRABAJO, TIPO: { in: tiposOT } },
  });
  if (!envio) throw new AppError(404, 'El envío no pertenece a la OT principal.');
  if (modo === 'reenviar' && (!confirmar || envio.ESTADO !== 'ENVIADO')) {
    throw new AppError(409, 'Confirme el reenvío de un correo aceptado por SMTP.');
  }
  if (modo === 'reintentar' && envio.ESTADO !== 'FALLIDO' &&
      !(envio.ESTADO === 'RESULTADO_INCIERTO' && confirmar)) {
    throw new AppError(409, 'Para un resultado incierto confirme primero que el cliente no recibió el correo.');
  }
  const posterior = await tx.correo_envios.findFirst({
    where: { MODULO: 'ordenes_trabajo', ID_REGISTRO: ot.ID_ORDEN_TRABAJO, ID_ENVIO_CORREO: { gt: idEnvio } },
    select: { ID_ENVIO_CORREO: true },
  });
  const activo = await tx.correo_envios.findFirst({
    where: { MODULO: 'ordenes_trabajo', ID_REGISTRO: ot.ID_ORDEN_TRABAJO,
      ESTADO: { in: ['PENDIENTE', 'EN_PROCESO', 'RESULTADO_INCIERTO'] }, ID_ENVIO_CORREO: { not: idEnvio } },
    select: { ID_ENVIO_CORREO: true },
  });
  if (posterior || activo) throw new AppError(409, 'Hay otro intento de envío. Revisa el historial actualizado.');
  const generacionActiva = await tx.quote.findFirst({
    where: { status: { in: ['PENDING', 'PROCESSING'] }, AND: [
      { data: { path: ['generacion', 'payload', 'id_registro'], equals: ot.ID_ORDEN_TRABAJO } },
      { data: { path: ['generacion', 'payload', 'tipo'], equals: 2 } },
      { data: { path: ['generacion', 'payload', 'action'], equals: 'ot_update_instrumentos' } },
    ] }, select: { id: true },
  });
  if (generacionActiva) throw new AppError(409, 'Hay un aviso en preparación para esta OT. Espera antes de enviar otro.');
  if (envio.ESTADO === 'RESULTADO_INCIERTO' && envio.ID_JOB) {
    const job = await getEmailQueue().getJob(envio.ID_JOB);
    const estado = await job?.getState();
    if (estado && !['failed', 'unknown'].includes(estado)) {
      throw new AppError(409, 'La cola aún conserva un resultado o está procesando el envío. Actualiza el historial.');
    }
  }
  const destinatario = ot.clientes?.CORREO?.trim() ?? '';
  if (!correoValido.safeParse(destinatario).success) throw new AppError(409, 'Corrige el correo del cliente en Clientes antes de continuar.');
  const documentos = await tx.documentos.findMany({
    where: { ID_ORDEN_TRABAJO_FK: ot.ID_ORDEN_TRABAJO, MIME_TYPE: 'application/pdf' },
    select: { version_documentos: { select: { RUTA_URL: true, CREATED_AT: true, VERSION: true, content_json: true },
      orderBy: [{ VERSION: 'desc' }, { ID_VERSION: 'desc' }] } },
  });
  const excel = seleccionarExcelOTVigente(ot.CODIGO_OT, documentos);
  if (!excel) throw new AppError(409, 'El Excel vigente todavía no está disponible. Revisa la generación documental.');
  const contexto = {
    ...((envio.CONTEXTO ?? {}) as Record<string, unknown>),
    emailDestino: destinatario, nombreCliente: ot.clientes?.NOMBRE_CONTACTO || ot.clientes?.RAZON_SOCIAL || 'Cliente',
    numeroOT: ot.CODIGO_OT, numeroCotizacion: ot.cotizaciones?.CODIGO_COTIZACION ?? ot.no_cotizacion ?? '',
    validarOTCliente: true,
  };
  const codigoAnterior = (envio.CONTEXTO as { numeroOT?: string } | null)?.numeroOT;
  if (codigoAnterior && codigoAnterior !== ot.CODIGO_OT && !confirmar) {
    throw new AppError(409, 'La OT cambió. Confirme el envío de la versión vigente.');
  }
  let nuevoId = idEnvio;
  if (modo === 'reintentar') {
    const idJob = nuevoIdColaCorreo();
    const reservado = await tx.correo_envios.updateMany({
      where: { ID_ENVIO_CORREO: idEnvio, ESTADO: envio.ESTADO, ID_JOB: envio.ID_JOB },
      data: { ESTADO: 'PENDIENTE', ID_JOB: idJob, DESTINATARIO: destinatario, CONTEXTO: contexto as Prisma.InputJsonObject,
        MINIO_LINKS: [excel], ULTIMO_ERROR: null, ENVIADO_AT: null, SOLICITADO_POR: usuario },
    });
    if (!reservado.count) throw new AppError(409, 'El envío cambió. Actualiza el historial.');
  } else {
    const nuevo = await registrarCorreoPendiente(tx, {
      to: destinatario, subject: `Reenvío: ${envio.ASUNTO.replace(/^Reenvío:\s*/i, '')}`,
      template_type: envio.TIPO as 'crear_ot' | 'actualizacion_ordenes',
      context_data: { ...contexto, reenvioDeEnvioId: idEnvio }, minio_links: [excel],
      id_registro: ot.ID_ORDEN_TRABAJO, id_cotizacion: ot.ID_COTIZACION_FK ?? undefined,
      modulo_origen: 'ordenes_trabajo', tabla_origen: 'ordenes_trabajo', notificar_usuario_id: usuario,
      tipo_entry: 'prod',
    });
    nuevoId = nuevo.ID_ENVIO_CORREO;
  }
  await registrarBitacora(tx, {
    action: modo === 'reintentar' ? 'REINTENTO_CORREO_OT' : 'REENVIO_CONFIRMADO_CORREO_OT',
    tableName: 'correo_envios', recordId: nuevoId, userId: usuario, ip,
    details: { idOt: ot.ID_ORDEN_TRABAJO, idEnvioAnterior: idEnvio, estadoAnterior: envio.ESTADO,
      errorAnterior: envio.ULTIMO_ERROR, destinatarioAnterior: envio.DESTINATARIO, destinatario,
      confirmacionExplicita: confirmar, documento: excel },
  });
  return { idEnvio: nuevoId, destinatario };
}

export async function recuperarGeneracionOT(tx: Tx, id: number, idJob: string, confirmar: boolean, usuario: number | null, ip: string) {
  const ot = await obtenerOTCliente(tx, id, true);
  const anterior = await tx.quote.findUnique({ where: { id: idJob } });
  const datos = anterior?.data as {
    generacion?: { payload?: { tipo?: number; id_registro?: number; action?: string; codigo_actual?: string } };
    recuperacionJob?: string; error?: string;
  } | null;
  if (anterior?.status !== 'FAILED' || datos?.generacion?.payload?.tipo !== 2 ||
      datos.generacion.payload.id_registro !== ot.ID_ORDEN_TRABAJO ||
      datos.generacion.payload.action !== 'ot_update_instrumentos' || datos.recuperacionJob) {
    throw new AppError(409, 'La generación no está disponible para recuperación.');
  }
  if (datos.generacion.payload.codigo_actual !== ot.CODIGO_OT && !confirmar) {
    throw new AppError(409, 'La OT cambió desde esa solicitud. Confirme la versión vigente antes de notificar.');
  }
  const activo = await tx.quote.findFirst({
    where: { status: { in: ['PENDING', 'PROCESSING'] }, AND: [
      { data: { path: ['generacion', 'payload', 'id_registro'], equals: ot.ID_ORDEN_TRABAJO } },
      { data: { path: ['generacion', 'payload', 'tipo'], equals: 2 } },
    ] }, select: { id: true },
  });
  if (activo) throw new AppError(409, 'Ya hay una generación en curso para esta OT.');
  const trabajo = await registrarGeneracionPendiente(tx, 'recuperar_aviso_ot', {
    tipo: 2, id_registro: ot.ID_ORDEN_TRABAJO, tipo_entry: 'prod', action: 'ot_update_instrumentos',
    id_usuario: usuario ?? undefined, id_cotizacion: ot.ID_COTIZACION_FK ?? undefined, force_regenerate: true,
  });
  await tx.quote.update({ where: { id: idJob }, data: { data: { ...datos, recuperacionJob: trabajo.id } as Prisma.InputJsonObject } });
  await registrarBitacora(tx, { action: 'REINTENTO_GENERACION_OT', tableName: 'ordenes_trabajo',
    recordId: ot.ID_ORDEN_TRABAJO, userId: usuario, ip, details: { idJobAnterior: idJob, idJob: trabajo.id } });
  return { idJob: trabajo.id };
}
