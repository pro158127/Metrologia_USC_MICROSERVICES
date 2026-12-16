// workers/plantillasWorker.ts
import 'dotenv/config';
import { PrismaClient, Prisma } from '@prisma/client';
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { readFile } from 'fs/promises';
import { requiredEnv } from '../lib/env.js';
import { registrarBitacora } from '../services/bitacora.service.js';

const prisma = new PrismaClient();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PYTHON = path.resolve(__dirname, '../../scripts/parse_excel_tarifas.py');

const CHUNK_UPSERT = 500;
const PRECIO_MAX = 9_999_999_999.99;

export interface PrecioPorAnio {
  anio: number;
  precio: number;
}

export interface ItemTarifaParseado {
  magnitud: string;
  instrumento: string;
  norma: string;
  tipoServicio: string;
  preciosPorAnio: PrecioPorAnio[];
}

export interface RespuestaParserPython {
  success: boolean;
  data: ItemTarifaParseado[];
  error?: string;
}

async function ejecutarParser(
  rutaArchivoLocal: string,
  mapeoConfig: object
): Promise<RespuestaParserPython> {
  const idUnico = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const mapeoPath = path.join(os.tmpdir(), `mapeo-${idUnico}.json`);
  const outputPath = path.join(os.tmpdir(), `output-${idUnico}.json`);
  
  await fs.promises.writeFile(mapeoPath, JSON.stringify(mapeoConfig), 'utf8');

  try {
    const args = [SCRIPT_PYTHON, '--file', rutaArchivoLocal, '--mapeo-file', mapeoPath, '--out-file', outputPath];
    const child = spawn('python3', args, { stdio: ['ignore', 'ignore', 'pipe'] });

    let stderr = '';
    child.stderr.on('data', (buf: Buffer) => { stderr += buf.toString('utf8'); });

    const exitCode: number = await new Promise<number>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', (code) => resolve(code ?? -1));
    });

    if (exitCode !== 0) {
      const msg = stderr.trim().slice(0, 2000) || `Parser Python terminó con código ${exitCode}`;
      throw new Error(msg);
    }

    const resultadoBruto = await readFile(outputPath, 'utf-8');
    const parsed = JSON.parse(resultadoBruto) as RespuestaParserPython;
    
    if (!parsed.success) {
      throw new Error(parsed.error ?? 'Parser Python reportó un error.');
    }
    
    return parsed;
  } finally {
    await fs.promises.rm(mapeoPath, { force: true }).catch(() => {});
    await fs.promises.rm(outputPath, { force: true }).catch(() => {});
  }
}

function identidad(item: ItemTarifaParseado): string {
  return JSON.stringify([item.magnitud, item.instrumento, item.norma, item.tipoServicio]);
}

export async function persistirTarifas(
  tx: Prisma.TransactionClient,
  items: ItemTarifaParseado[]
): Promise<number> {
  const consolidadas = new Map<string, ItemTarifaParseado>();
  for (const item of items) {
    const clave = identidad(item);
    for (const precio of item.preciosPorAnio) {
      if (!Number.isInteger(precio.anio) || precio.anio < 2000 || precio.anio > 2099 ||
          !Number.isFinite(precio.precio) || precio.precio < 0 || precio.precio > PRECIO_MAX) continue;
      let tarifa = consolidadas.get(clave);
      if (!tarifa) {
        tarifa = { ...item, preciosPorAnio: [] };
        consolidadas.set(clave, tarifa);
      }
      const anterior = tarifa.preciosPorAnio.find((fila) => fila.anio === precio.anio);
      if (anterior && anterior.precio !== precio.precio) {
        throw new Error(`Precios distintos para "${item.instrumento}" en ${precio.anio}. Corrige las filas duplicadas.`);
      }
      if (!anterior) tarifa.preciosPorAnio.push(precio);
    }
  }
  items = [...consolidadas.values()];
  if (items.length === 0) throw new Error('No se encontraron precios válidos en las columnas y años configurados.');

  const reactivadas = await tx.tarifas.updateMany({
    where: { ESTADO: { not: 'ACTIVO' }, OR: items.map((item) => ({
      MAGNITUD: item.magnitud, Instrumento: item.instrumento, Norma: item.norma, TIPO_SERVICIO: item.tipoServicio,
    })) },
    data: { ESTADO: 'ACTIVO' },
  });

  const MAGNITUD: string[] = [];
  const Instrumento: string[] = [];
  const Norma: string[] = [];
  const TIPO_SERVICIO: string[] = [];

  for (const item of items) {
    MAGNITUD.push(item.magnitud);
    Instrumento.push(item.instrumento);
    Norma.push(item.norma);
    TIPO_SERVICIO.push(item.tipoServicio);
  }

  // 1. Insertamos o actualizamos las tarifas maestras
  const tarifas = await tx.$queryRaw<
    { ID_TARIFA: number; MAGNITUD: string; Instrumento: string; Norma: string; TIPO_SERVICIO: string }[]
  >`
    INSERT INTO public.tarifas ("MAGNITUD", "Instrumento", "Norma", "TIPO_SERVICIO", "ESTADO")
    SELECT * FROM UNNEST(
      ${MAGNITUD}::text[],
      ${Instrumento}::text[],
      ${Norma}::text[],
      ${TIPO_SERVICIO}::text[],
      ARRAY_FILL('ACTIVO'::text, ARRAY[${items.length}]::int[])::text[]
    )
    ORDER BY 1, 2, 3, 4
   ON CONFLICT ("MAGNITUD", "Instrumento", "Norma", "TIPO_SERVICIO")
   DO UPDATE SET "ESTADO" = 'ACTIVO'
    RETURNING "ID_TARIFA", "MAGNITUD", "Instrumento", "Norma", "TIPO_SERVICIO"
  `;

  const idPorIdentidad = new Map<string, number>();
  for (const t of tarifas) {
    idPorIdentidad.set(
      JSON.stringify([t.MAGNITUD, t.Instrumento, t.Norma, t.TIPO_SERVICIO]),
      t.ID_TARIFA
    );
  }

  const historial = new Map<string, { ID_TARIFA_FK: number; FECHA_INICIO: Date; FECHA_FIN: Date | null; PRECIO_U: number }>();

  // 2. Preparamos el historial de precios
  for (const item of items) {
    const idTarifa = idPorIdentidad.get(identidad(item));
    if (idTarifa === undefined) continue;

    const preciosOrdenados = [...item.preciosPorAnio].sort((a, b) => a.anio - b.anio);
    for (let i = 0; i < preciosOrdenados.length; i++) {
      const { anio, precio } = preciosOrdenados[i];
      if (typeof precio !== 'number' || Number.isNaN(precio) || precio < 0 || precio > PRECIO_MAX) {
        continue;
      }
      const fechaInicio = new Date(`${anio}-01-01T00:00:00.000Z`);
      let fechaFin: Date | null = null;
      if (i < preciosOrdenados.length - 1) {
        fechaFin = new Date(`${anio + 1}-01-01T00:00:00.000Z`);
      }
      historial.set(`${idTarifa}:${anio}`, {
        ID_TARIFA_FK: idTarifa,
        FECHA_INICIO: fechaInicio,
        FECHA_FIN: fechaFin,
        PRECIO_U: Math.round(precio * 100) / 100,
      });
    }
  }

  const filas = [...historial.values()];
  let cambiosReales = reactivadas.count;

  // 3. Upsert del historial con validación estricta de cambios
  for (let i = 0; i < filas.length; i += CHUNK_UPSERT) {
    const chunk = filas.slice(i, i + CHUNK_UPSERT);
    
    // Prisma captura el número de filas afectadas por la consulta
    const filasAfectadas = await tx.$executeRaw`
      INSERT INTO public.historial_tarifas ("ID_TARIFA_FK", "FECHA_INICIO", "FECHA_FIN", "PRECIO_U")
      SELECT * FROM UNNEST(
        ${chunk.map((r) => r.ID_TARIFA_FK)}::int[],
        ${chunk.map((r) => r.FECHA_INICIO.toISOString())}::text[]::timestamptz[],
        ${chunk.map((r) => r.FECHA_FIN ? r.FECHA_FIN.toISOString() : null)}::text[]::timestamptz[],
        ${chunk.map((r) => r.PRECIO_U)}::numeric(12,2)[]
      )
      ON CONFLICT ("ID_TARIFA_FK", "FECHA_INICIO")
      DO UPDATE SET
        "PRECIO_U" = EXCLUDED."PRECIO_U",
        "FECHA_FIN" = LEAST(public.historial_tarifas."FECHA_FIN", EXCLUDED."FECHA_FIN")
      WHERE public.historial_tarifas."PRECIO_U" != EXCLUDED."PRECIO_U"
         OR public.historial_tarifas."FECHA_FIN" IS DISTINCT FROM
            LEAST(public.historial_tarifas."FECHA_FIN", EXCLUDED."FECHA_FIN")
    `;

    cambiosReales += filasAfectadas;
  }

  // Incluye fechas de años ya publicados y cambios manuales al cerrar intervalos solapados.
  cambiosReales += await tx.$executeRaw`
    WITH periodos AS (
      SELECT "ID_HISTORIAL",
        LEAD("FECHA_INICIO") OVER (PARTITION BY "ID_TARIFA_FK" ORDER BY "FECHA_INICIO") AS siguiente
      FROM public.historial_tarifas
      WHERE "ID_TARIFA_FK" = ANY(${tarifas.map((tarifa) => tarifa.ID_TARIFA)}::int[])
    )
    UPDATE public.historial_tarifas AS precio SET "FECHA_FIN" = periodos.siguiente
    FROM periodos
    WHERE precio."ID_HISTORIAL" = periodos."ID_HISTORIAL"
      AND periodos.siguiente IS NOT NULL
      AND (precio."FECHA_FIN" IS NULL OR precio."FECHA_FIN" > periodos.siguiente)
  `;
  return cambiosReales;
}

export async function procesarPlantillaJob(
  idVersion: number,
  rutaArchivoLocal: string,
  mapeoConfig: object,
  clientIp?: string,
): Promise<string> { // 🔥 Ahora retorna un string
  const response = await ejecutarParser(rutaArchivoLocal, mapeoConfig);
  const items = response.data ?? [];
  
  // Retornamos el resultado de la transacción
  return await prisma.$transaction(
    async (tx) => {
      const version = await tx.version_plantillas.findUniqueOrThrow({
        where: { ID_VERSION_PLANTILLA: idVersion },
        select: { VERSION: true, ID_PLANTILLA_FK: true, ID_USUARIO_CREADOR_FK: true, ESTADO: true },
      });
      const cantidadCambios = await persistirTarifas(tx, items);
      
      const logMensaje = cantidadCambios === 0 
        ? "Procesado sin novedades. No se encontraron cambios en las tarifas." 
        : `Actualización exitosa. Se insertaron o modificaron ${cantidadCambios} registros.`;
        console.log(`Versión ${idVersion}: ${logMensaje}`);
const versionActualizada = await tx.version_plantillas.update({
        where: { ID_VERSION_PLANTILLA: idVersion },
        data: { ESTADO: 'COMPLETADO', PROCESADO_EN: new Date(), ERROR_LOG: logMensaje },
        select: { ID_USUARIO_CREADOR_FK: true } // 🔥 Pedimos que nos devuelva el ID del dueño
      });

      await registrarBitacora(tx, {
        action: 'IMPORT_TARIFFS',
        tableName: 'tarifas',
        recordId: `importacion-version-${idVersion}`,
        userId: versionActualizada.ID_USUARIO_CREADOR_FK,
        ip: clientIp,
        details: {
          templateVersionId: idVersion,
          templateId: version.ID_PLANTILLA_FK,
          templateVersion: version.VERSION,
          rowsAffected: cantidadCambios,
          statusBefore: version.ESTADO,
          statusAfter: 'COMPLETADO',
          source: 'catálogo importado desde plantilla Excel',
        },
      });

      try {
        console.log(`Intentando notificar a Fastify sobre la finalización del job de plantilla (Versión ${idVersion})...`);
        await fetch('http://backend:3001/api/internal/emitir-socket', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-worker-secret': requiredEnv('INTERNAL_API_SECRET')
          },
          body: JSON.stringify({
            evento: 'job_plantilla_terminado',
            room: String(versionActualizada.ID_USUARIO_CREADOR_FK), // 🔥 ¡Aquí está la magia!
            payload: { 
               idVersion, 
               mensaje: logMensaje, 
               status: 'COMPLETADO' 
            }
          })
        });
      } catch (err) {
        console.error("Fallo al contactar a Fastify:", err);
      }

      return logMensaje; // 🔥 Devolvemos el mensaje hacia afuera
    },
    { timeout: 120000 }
  );
}
