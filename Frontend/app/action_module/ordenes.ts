// app/actions/ordenes.actions.ts
'use server';

import { auth } from '@/app/Login/types/auth';
import { headers } from 'next/headers';
import { fastifyRequest } from '@/app/lib/api/fastifyClient';
import type {
  OrdenTrabajoModel,
  ClienteModel,
  UsuarioModel,
  RolesModel,
  TarifaModel,
  DocumentoModel,
} from '@/tipos/entidades';

type UsuarioConRolModel = UsuarioModel & { rol: RolesModel };

export interface DatosInicialesOrdenes {
  ordenes: OrdenTrabajoModel[];
  clientes: ClienteModel[];
  usuarios: UsuarioConRolModel[];
  roles: RolesModel[];
  tarifas: TarifaModel[];
  version: DocumentoModel[];
}

export async function obtenerTecnicosOrdenes(): Promise<{ idUsuario: number; nombreCompleto: string }[]> {
  return fastifyRequest(await auth(), '/api/v1/ordenes/tecnicos');
}

export async function obtenerOrdenesListado(): Promise<OrdenTrabajoModel[]> {
  return fastifyRequest(await auth(), '/api/v1/ordenes/listado');
}

export interface CotizacionImportable {
  idCotizacion: number;
  codigo: string;
  cliente: string;
  createdAt: string;
  estado: 'APROBADA';
  equiposContados: number;
  otsExistentes: { id: number; codigo: string; version: number | null; estado: string | null }[];
}

export async function obtenerCotizacionesImportables(options: { page: number; busqueda?: string }) {
  const session = await auth();
  const params = new URLSearchParams({ page: String(options.page), limit: '20' });
  if (options.busqueda?.trim()) params.set('busqueda', options.busqueda.trim());
  return fastifyRequest<{
    ok: true;
    data: CotizacionImportable[];
    meta: { total: number; page: number; limit: number; totalPages: number };
  }>(session, `/api/v1/ordenes/cotizaciones-importables?${params.toString()}`);
}

export async function obtenerDatosIniciales(): Promise<DatosInicialesOrdenes> {
  try {
    const session = await auth();
    return await fastifyRequest<DatosInicialesOrdenes>(
      session,
      '/api/v1/ordenes/datos-iniciales'
    );
  } catch (error) {
    console.error('Error cargando datos iniciales:', error);
    throw error;
  }
}

import {ImportarOTPayload,RespuestaWorkerJob,PollingJobStatus} from "@/tipos/importaciones"

// 2. Enviar la orden al Worker
export async function procesarImportacionOTAction(payload: ImportarOTPayload): Promise<RespuestaWorkerJob> {
  try {
    const session = await auth();
    const requestHeaders = await headers();
    const forwardedIp = requestHeaders.get('x-real-ip') ?? requestHeaders.get('x-forwarded-for')?.split(',')[0];
    const clientIp = forwardedIp?.trim().replace(/^::ffff:/, '') || '127.0.0.1';
    return await fastifyRequest<RespuestaWorkerJob>(
      session,
      '/api/v1/ordenes/importar-ote',
      {
        method: 'POST',
        body: payload,
        tokenClaims: { clientIp },
      }
    );
  } catch (error: unknown) {
    console.error('Error enviando OT al worker:', error);
    return { ok: false, error: error instanceof Error ? error.message : 'Error de conexión con el servidor' };
  }
}

// 3. Polling para revisar si el Worker terminó
export async function consultarEstadoJobAction(idJob: string): Promise<PollingJobStatus> {
  try {
    const session = await auth();
    return await fastifyRequest<PollingJobStatus>(session, `/api/v1/jobs/${idJob}`);
  } catch {
    return { status: 'FAILED', data: { error: 'Error de red consultando el Job' } };
  }
}

export interface InstrumentoConsolidar {
  idDetalle?: number;
  item: number;
  tipoServicio: string;
  instrumento: string;
  fabricante: string | null;
  modelo: string | null;
  serie: string | null;
  codigoInventario: string | null;
  ubicacion: string | null;
  puntosCalibrar?: string[];
  unidad?: string | null;
  intervaloRango?: string | null;
  resolucion?: string | null;
  declaracionConformidad: boolean;
  limiteControlEMC?: string | null;
  docEspecificacion?: string | null;
  reglaDecision?: string | null;
  asignado: number;
}

export interface ConsolidarOtPayload {
  codigoActual?: string;
  notificarCliente?: boolean;
  observaciones?: string | null;
  razonSocialCert: string | null;
  nitCert: string | null;
  correoCertificados: string | null;
  direccionCert: string | null;
  ciudadCert: string | null;
  correoFactura: string | null;
  responsableUsc: string | null;
  fechaDiligenciamiento: string | null;
  fechaLimiteFacturacion?: string | null;
  fechaCalibracion?: string | null;
  horaCalibracion?: string | null;
  personaContactar?: string | null;
  telefonoCalibracion?: string | null;
  lugarCalibracion: string;
  estadoOrden: string;
  instrumentos: InstrumentoConsolidar[];
}

// Reutilizamos el tipo RespuestaWorkerJob si tu endpoint de Fastify devuelve { ok, id_job }
export async function consolidarOrdenTrabajoAction(
  idOt: string | number,
  payload: ConsolidarOtPayload
): Promise<RespuestaWorkerJob & { codigo?: string; responsable?: string | null; id_job_correo?: string }> {
  try {
    const session = await auth();
    // Enviamos el PUT al endpoint de Fastify que creamos anteriormente
    return await fastifyRequest<RespuestaWorkerJob & { codigo?: string; responsable?: string | null; id_job_correo?: string }>(
      session,
      `/api/v1/ordenes/${idOt}/consolidar`,
      {
        method: 'PUT',
        body: payload,
      }
    );
  } catch (error: unknown) {
    console.error('Error consolidando OT:', error);
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Error de conexión con el servidor',
    };
  }
}

export type HistorialCorreoOT = {
  maestra: { id: number; codigo: string };
  correoCliente: string | null;
  envios: { id: number; tipo: string; destinatario: string; asunto: string; estado: string;
    error: string | null; intentos: number; creadoAt: string; enviadoAt: string | null;
    solicitadoPor: string | null; codigoOT: string | null }[];
  generaciones: { id: string; estado: string; error: string | null; codigoOT: string | null }[];
};

export async function obtenerHistorialCorreoOT(id: string): Promise<HistorialCorreoOT> {
  const respuesta = await fastifyRequest<{ data: HistorialCorreoOT }>(
    await auth(), `/api/v1/ordenes/${id}/historial-correo`,
  );
  return respuesta.data;
}

export async function solicitarRecuperacionCorreoOT(
  id: string, idEnvio: number, modo: 'reintentar' | 'reenviar', confirmar: boolean,
) {
  try {
    return await fastifyRequest<{ ok: boolean; error?: string }>(await auth(),
      `/api/v1/ordenes/${id}/historial-correo/${idEnvio}/${modo}`,
      { method: 'POST', body: { confirmar } });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'No se pudo recuperar el correo.' };
  }
}

export async function solicitarGeneracionCorreoOT(id: string, idJob: string, confirmar: boolean) {
  try {
    return await fastifyRequest<{ ok: boolean; error?: string }>(await auth(),
      `/api/v1/ordenes/${id}/historial-correo/generacion/${idJob}/reintentar`,
      { method: 'POST', body: { confirmar } });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'No se pudo recuperar la generación.' };
  }
}
