import { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from 'fastify-type-provider-zod';
import { AppError } from '../lib/errors.js';
import { assertModuleAccess, assertPermission } from '../lib/permissions.js';
import { registrarBitacora } from '../services/bitacora.service.js';
import {
  actualizarPrecioTarifaBodySchema,
  actualizarTarifaBodySchema,
  cambiarEstadoTarifaBodySchema,
  crearTarifaBodySchema,
  idParamSchema,
  respuestaListaTarifasSchema,
  respuestaTarifaSchema,
  tarifaRawToDtoSchema,
} from './tarifas.schemas.js';

async function registrarPrecio(
  tx: Prisma.TransactionClient,
  idTarifa: number,
  precio: number,
  inicio?: Date | string | null,
  fin?: Date | string | null,
): Promise<void> {
  if (!Number.isFinite(precio) || precio < 0) {
    throw new AppError(400, 'El precio debe ser un número finito mayor o igual a cero.');
  }
  const [tarifa] = await tx.$queryRaw<{ ID_TARIFA: number }[]>`SELECT "ID_TARIFA" FROM tarifas WHERE "ID_TARIFA" = ${idTarifa} FOR UPDATE`;
  if (!tarifa) throw new AppError(404, 'Tarifa no encontrada.');

  const vigente = await tx.historial_tarifas.findFirst({
    where: { ID_TARIFA_FK: idTarifa },
    orderBy: { FECHA_INICIO: 'desc' },
  });
  const fechaInicio = inicio ? new Date(inicio) : new Date();
  const fechaFin = fin ? new Date(fin) : null;
  if (Number.isNaN(fechaInicio.getTime()) || (fechaFin && Number.isNaN(fechaFin.getTime()))) {
    throw new AppError(400, 'Las fechas de vigencia deben ser fechas válidas.');
  }
  if ((vigente && fechaInicio <= vigente.FECHA_INICIO) || (fechaFin && fechaFin <= fechaInicio)) {
    throw new AppError(409, 'La nueva vigencia debe empezar después de la vigente y terminar después de su inicio.');
  }
  await tx.historial_tarifas.updateMany({
    where: { ID_TARIFA_FK: idTarifa, OR: [{ FECHA_FIN: null }, { FECHA_FIN: { gt: fechaInicio } }] },
    data: { FECHA_FIN: fechaInicio },
  });
  await tx.historial_tarifas.create({
    data: { ID_TARIFA_FK: idTarifa, PRECIO_U: precio, FECHA_INICIO: fechaInicio, FECHA_FIN: fechaFin },
  });
}

export default async function tarifasRoutes(fastify: FastifyInstance) {
  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/api/v1/tarifas',
    {
      preHandler: [fastify.authenticate],
      schema: {
        response: { 200: respuestaListaTarifasSchema },
      },
    },
    async (request) => {
      assertModuleAccess(request, 'cotizaciones');
      const tarifas = await fastify.prisma.tarifas.findMany({
        include: {
          historial_tarifas: {
            orderBy: { FECHA_INICIO: 'desc' },
          },
        },
        orderBy: { ID_TARIFA: 'desc' },
      });

      return {
        ok: true as const,
        data: tarifas.map((t) => tarifaRawToDtoSchema.parse(t)),
      };
    }
  );

  app.put(
    '/api/v1/tarifas/:id',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: idParamSchema,
        body: actualizarTarifaBodySchema,
        response: { 200: respuestaTarifaSchema },
      },
    },
    async (request) => {
      assertPermission(request, 'cotizaciones', 'gestionar_catalogo_tarifas');
      const { idTarifa, precioVigente, fechaInicio, fechaFin, ...camposTarifa } = request.body;

      if (!idTarifa) throw new AppError(400, 'ID de tarifa requerido.');

      const tarifaActualizada = await fastify.prisma.$transaction(async (tx) => {
        const anterior = await tx.tarifas.findUniqueOrThrow({
          where: { ID_TARIFA: idTarifa },
          include: { historial_tarifas: { orderBy: { FECHA_INICIO: 'desc' }, take: 1 } },
        });
        const updateData: Record<string, string> = {};
        if (camposTarifa.magnitud !== undefined && camposTarifa.magnitud !== anterior.MAGNITUD) {
          updateData.MAGNITUD = camposTarifa.magnitud;
        }
        if (camposTarifa.tipoServicio !== undefined && camposTarifa.tipoServicio !== anterior.TIPO_SERVICIO) {
          updateData.TIPO_SERVICIO = camposTarifa.tipoServicio;
        }
        if (camposTarifa.instrumento !== undefined && camposTarifa.instrumento !== anterior.Instrumento) {
          updateData.Instrumento = camposTarifa.instrumento;
        }
        if (camposTarifa.norma !== undefined && camposTarifa.norma !== anterior.Norma) {
          updateData.Norma = camposTarifa.norma;
        }
        if (precioVigente != null) await registrarPrecio(tx, idTarifa, precioVigente, fechaInicio, fechaFin);
        let resultado;
        if (Object.keys(updateData).length > 0) {
          resultado = await tx.tarifas.update({
            where: { ID_TARIFA: idTarifa },
            data: updateData,
            include: { historial_tarifas: { orderBy: { FECHA_INICIO: 'desc' } } },
          });
        } else {
          resultado = await tx.tarifas.findUniqueOrThrow({
            where: { ID_TARIFA: idTarifa },
            include: { historial_tarifas: { orderBy: { FECHA_INICIO: 'desc' } } },
          });
        }
        if (precioVigente != null || Object.keys(updateData).length > 0) {
          await registrarBitacora(tx, {
            action: precioVigente != null ? 'UPDATE' : 'UPDATE_METADATA',
            tableName: 'tarifas',
            recordId: idTarifa,
            userId: Number(request.user?.sub ?? 0) || null,
            ip: request.ip,
            details: {
              before: {
                instrumento: anterior.Instrumento,
                magnitud: anterior.MAGNITUD,
                tipoServicio: anterior.TIPO_SERVICIO,
                norma: anterior.Norma,
                estado: anterior.ESTADO,
                precioVigente: anterior.historial_tarifas[0]?.PRECIO_U?.toString() ?? null,
              },
              after: {
                instrumento: resultado.Instrumento,
                magnitud: resultado.MAGNITUD,
                tipoServicio: resultado.TIPO_SERVICIO,
                norma: resultado.Norma,
                estado: resultado.ESTADO,
                precioVigente: resultado.historial_tarifas[0]?.PRECIO_U?.toString() ?? null,
              },
            },
          });
        }
        return resultado;
      });

      return { ok: true as const, data: tarifaRawToDtoSchema.parse(tarifaActualizada) };
    }
  );

  app.post(
    '/api/v1/tarifas',
    {
      preHandler: [fastify.authenticate],
      schema: {
        body: crearTarifaBodySchema,
        response: { 200: respuestaTarifaSchema },
      },
    },
    async (request) => {
      assertPermission(request, 'cotizaciones', 'gestionar_catalogo_tarifas');
      const precio = Number(request.body.precioInicial);
      if (!Number.isFinite(precio) || precio < 0) {
        throw new AppError(400, 'El precio inicial debe ser un número válido.');
      }

      const ahora = new Date();
      const fechaInicio = request.body.fechaInicio ? new Date(request.body.fechaInicio) : ahora;
      const fechaFin = request.body.fechaFin ? new Date(request.body.fechaFin) : null;
      if (Number.isNaN(fechaInicio.getTime()) || (fechaFin && Number.isNaN(fechaFin.getTime())) ||
          (fechaFin && fechaFin <= fechaInicio)) {
        throw new AppError(400, 'La vigencia debe usar fechas válidas y la fecha fin debe ser posterior a la inicial.');
      }

      const nuevaTarifa = await fastify.prisma.$transaction(async (tx) => {
        const nueva = await tx.tarifas.create({
          data: {
            MAGNITUD: request.body.magnitud,
            TIPO_SERVICIO: request.body.tipoServicio,
            Instrumento: request.body.instrumento,
            Norma: request.body.norma || 'n/a',
            ESTADO: 'ACTIVO',
            historial_tarifas: {
              create: {
                PRECIO_U: precio,
                FECHA_INICIO: fechaInicio,
                FECHA_FIN: fechaFin,
              },
            },
          },
          include: { historial_tarifas: true },
        });
        await registrarBitacora(tx, {
          action: 'CREATE',
          tableName: 'tarifas',
          recordId: nueva.ID_TARIFA,
          userId: Number(request.user?.sub ?? 0) || null,
          ip: request.ip,
          details: {
            after: {
              instrumento: nueva.Instrumento,
              magnitud: nueva.MAGNITUD,
              tipoServicio: nueva.TIPO_SERVICIO,
              norma: nueva.Norma,
              estado: nueva.ESTADO,
              precioVigente: nueva.historial_tarifas[0]?.PRECIO_U?.toString() ?? null,
            },
          },
        });
        return nueva;
      });

      return { ok: true as const, data: tarifaRawToDtoSchema.parse(nuevaTarifa) };
    }
  );

  app.put(
    '/api/v1/tarifas/:id/precio',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: idParamSchema,
        body: actualizarPrecioTarifaBodySchema,
        response: { 200: respuestaTarifaSchema },
      },
    },
    async (request) => {
      assertPermission(request, 'cotizaciones', 'gestionar_catalogo_tarifas');
      const { idTarifa, nuevoPrecio, fechaInicio, fechaFin } = request.body;
      const tarifaActualizada = await fastify.prisma.$transaction(async (tx) => {
        const anterior = await tx.tarifas.findUniqueOrThrow({
          where: { ID_TARIFA: idTarifa },
          include: { historial_tarifas: { orderBy: { FECHA_INICIO: 'desc' }, take: 1 } },
        });
        await registrarPrecio(tx, idTarifa, nuevoPrecio, fechaInicio, fechaFin);
        const actualizada = await tx.tarifas.findUniqueOrThrow({
          where: { ID_TARIFA: idTarifa },
          include: {
            historial_tarifas: {
              orderBy: { FECHA_INICIO: 'desc' },
            },
          },
        });
        await registrarBitacora(tx, {
          action: 'UPDATE_PRICE',
          tableName: 'tarifas',
          recordId: idTarifa,
          userId: Number(request.user?.sub ?? 0) || null,
          ip: request.ip,
          details: {
            before: { precioVigente: anterior.historial_tarifas[0]?.PRECIO_U?.toString() ?? null },
            after: { precioVigente: actualizada.historial_tarifas[0]?.PRECIO_U?.toString() ?? null, fechaInicio },
          },
        });
        return actualizada;
      });

      return { ok: true as const, data: tarifaRawToDtoSchema.parse(tarifaActualizada) };
    }
  );

  app.patch(
    '/api/v1/tarifas/:id/estado',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: idParamSchema,
        body: cambiarEstadoTarifaBodySchema,
        response: { 200: respuestaTarifaSchema },
      },
    },
    async (request) => {
      assertPermission(request, 'cotizaciones', 'gestionar_catalogo_tarifas');
      const tarifa = await fastify.prisma.$transaction(async (tx) => {
        const anterior = await tx.tarifas.findUniqueOrThrow({ where: { ID_TARIFA: request.params.id } });
        const actualizada = await tx.tarifas.update({
          where: { ID_TARIFA: request.params.id },
          data: { ESTADO: request.body.nuevoEstado },
          include: { historial_tarifas: { orderBy: { FECHA_INICIO: 'desc' } } },
        });
        await registrarBitacora(tx, {
          action: 'UPDATE_STATUS',
          tableName: 'tarifas',
          recordId: request.params.id,
          userId: Number(request.user?.sub ?? 0) || null,
          ip: request.ip,
          details: { before: { estado: anterior.ESTADO }, after: { estado: actualizada.ESTADO } },
        });
        return actualizada;
      });

      return { ok: true as const, data: tarifaRawToDtoSchema.parse(tarifa) };
    }
  );
}
