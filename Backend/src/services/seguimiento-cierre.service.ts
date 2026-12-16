import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** Devuelve las condiciones pendientes de cada OT operativa. */
export async function pendientesSeguimiento(tx: Tx, idCotizacion: number): Promise<string[]> {
  const ots = await tx.ordenes_trabajo.findMany({
    where: { ID_COTIZACION_FK: idCotizacion, VIGENTE: true },
    select: {
      ID_ORDEN_TRABAJO: true,
      CODIGO_OT: true,
      ID_OT_PADRE_FK: true,
      estado: true,
      estado_pago: true,
      recepciones_equipo: {
        where: { VIGENTE: true, activacion: { not: false } },
        select: { ESTADO: true },
      },
    },
  });

  const maestras = new Set(ots.map((ot) => ot.ID_OT_PADRE_FK));
  const operativas = ots.filter((ot) => !maestras.has(ot.ID_ORDEN_TRABAJO));
  if (!operativas.length) return ['No hay órdenes de trabajo operativas vigentes.'];
  return operativas.flatMap((ot) => {
    const faltan = [
      ot.estado !== 'Certificado_enviado' ? 'enviar los certificados' : null,
      ot.estado_pago !== 'PAGADO' ? 'registrar el pago' : null,
      !ot.recepciones_equipo.length ? 'crear la recepción' :
        ot.recepciones_equipo.some((r) => r.ESTADO !== 'ENTREGADO') ? 'completar la entrega de la recepción' : null,
    ].filter(Boolean);
    return faltan.length ? [`${ot.CODIGO_OT}: ${faltan.join(', ')}.`] : [];
  });
}

export async function cotizacionListaParaSeguimiento(tx: Tx, idCotizacion: number): Promise<boolean> {
  return (await pendientesSeguimiento(tx, idCotizacion)).length === 0;
}

/** Completes the approved quote's commercial handoff once all delivery conditions hold. */
export async function cerrarSeguimientoSiCompleto(
  tx: Tx,
  idCotizacion: number,
  idUsuario: number | null,
): Promise<boolean> {
  if (!(await cotizacionListaParaSeguimiento(tx, idCotizacion))) return false;

  const cotizacion = await tx.cotizaciones.findUnique({
    where: { ID_COTIZACION: idCotizacion },
    select: { ESTADO: true, CODIGO_COTIZACION: true },
  });
  if (!cotizacion || cotizacion.ESTADO !== 'APROBADA') return false;

  const cierre = await tx.cotizaciones.updateMany({
    where: { ID_COTIZACION: idCotizacion, ESTADO: 'APROBADA' },
    data: { ESTADO: 'EN_SEGUIMIENTO' },
  });
  if (cierre.count !== 1) return false;
  await tx.historial_estado_cotizacion.create({
    data: {
      ID_COTIZACION_FK: idCotizacion,
      ESTADO_ANTERIOR: 'APROBADA',
      ESTADO_NUEVO: 'EN_SEGUIMIENTO',
      ID_USUARIO_FK: idUsuario,
      MOTIVO: 'Entrega completa: pago registrado, certificados enviados y recepciones finalizadas.',
    },
  });
  await tx.seguimientos_comerciales.create({
    data: {
      ID_COTIZACION_FK: idCotizacion,
      TIPO: 'OTRO',
      DESCRIPCION: `Cierre de entrega completado para la cotización ${cotizacion.CODIGO_COTIZACION}.`,
      RESULTADO: 'ENTREGA_COMPLETA',
      ID_USUARIO_FK: idUsuario,
      ORIGEN: 'SISTEMA',
    },
  });
  return true;
}
