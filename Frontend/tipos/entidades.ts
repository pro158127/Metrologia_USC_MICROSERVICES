// ============================================================
// entidades.ts
// Tipos de ENTIDADES explícitos (espejo del schema, camelCase).
// Reemplaza los tipos derivados de `@prisma/client` para que el
// frontend no dependa del ORM.
// ============================================================

import type { Estados, statuscliente, tipocliente, ProveedorAlmacenamiento } from './enums';

export interface RolesModel {
  idRol: number;
  nombreRol: string;
  permisos: unknown;
  justificacion: string;
  directrizDirector: boolean;
}

export interface UsuarioModel {
  idUsuario: number;
  nombreCompleto: string;
  idRol: number;
  correo: string;
  createdAt: Date | string;
  updatedAt: Date | string | null;
  estado: boolean;
  intentos: number;
  elminado: boolean;
  rol?: RolesModel;
}

export interface HistorialTarifaModel {
  idHistorial: number;
  idTarifa: number;
  fechaInicio: Date | string;
  fechaFin: Date | string | null;
  precioU: number | string;
}

export interface TarifaModel {
  idTarifa: number;
  magnitud: string;
  tipoServicio: string;
  estado: string;
  Instrumento: string;
  Norma: string;
  historial: HistorialTarifaModel[];
}

export interface NotificacionModel {
  idNotificacion: number;
  idUsuario: number;
  mensaje: string;
  modulo: string;
  visto: boolean;
  nivelPrioridad: string;
  createdAt: Date | string;
}

export interface AuditLogModel {
  action: string;
  tableName: string;
  recordId: string;
  userId: number | null;
  createdAt: Date | string;
  details: unknown;
  ip: string;
  id: number;
}
export interface PlantillaSelloModel {
  idPlantillaSello: number;
  nombre: string;
  descripcion: string | null;
  templatePdfKey: string | null;
  documentArea: unknown | null;
  watermarkAreas: unknown | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface VersionPlantillaModel {
  idVersionPlantilla: number;
  idPlantilla: number;
  version: number;
  mapeoExcelJson: unknown | null;
  idUsuarioCreador: number;
  createdAt: Date | string;
  iddocumentos: number | null;
}

export interface PlantillaModel {
  idPlantilla: number;
  modulo: string;
  activa: boolean;
  nombre: string;
  versiones: VersionPlantillaModel[];
}

export interface VersionDocumentoModel {
  idVersion: number;
  idDocumento: number;
  version: number;
  rutaUrl: string;
  createdAt: Date | string;
  usuario_fk: number;
  content_json: unknown | null;
}

export interface DocumentoModel {
  idDocumento: number;
  nombre: string;
  rutaUrl: string;
  proveedor: ProveedorAlmacenamiento;
  mimeType: string;
  createdAt: Date | string;
  idCotizacion: number | null;
  idOrdenTrabajo: number | null;
  idRecepcion: number | null;
  idPlantilla: number | null;
  ordenPagoId: number | null;
  versiones: VersionDocumentoModel[];
}

export interface ClienteModel {
  idCliente: number;
  nitCedula: string;
  razonSocial: string;
  correo: string;
  nombreContacto: string | null;
  telefono: string | null;
  observacion: string | null;
  idRutDocumento: number | null;
  status: statuscliente;
  createat: Date | string;
  dirrecion: string;
  updatedAt: Date | string;
  ciudad: string | null;
  tipoCliente: tipocliente;
}

export interface CotizacionDetalleModel {
  idDetalle: number;
  idCotizacion: number;
  equipoDescripcion: string;
  tipoServicio: string;
  magnitud: string;
  normaTecnica: string | null;
  cantidad: number;
  valorUnitario: number | string;
  valorTotal: number | string;
  sitio: string | null;
  idUnidades: string[];
}

export interface HistorialEstadoCotizacionModel {
  id: number;
  idCotizacion: number;
  estadoAnterior: Estados | null;
  estadoNuevo: Estados;
  idUsuario: number | null;
  motivo: string | null;
  createdAt: Date | string;
}

export interface HistorialCambioItem {
  id: string;
  numeroVersion: string;
  fechaCambio: string | Date;
  descripcion: string;
  requiereValidacionHoja: boolean;
  observaciones: string | null | undefined;
  aprobo: string;
  idCotizacion: number;
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface CotizacionModel {
  idCotizacion: number;
  codigo: string;
  idCliente: number | null;
  montoTotal: number | string | null;
  createdAt: Date | string;
  fechaVencimiento?: Date | string;
  updatedAt: Date | string | null;
  viaticos: number | string | null;
  estado: Estados;
  enviar: boolean;
  descuento: number | null;
  motivoRechazo: string | null;
  detalles: CotizacionDetalleModel[];
  cliente: ClienteModel | null;
  historialEstados: HistorialEstadoCotizacionModel[];
  Historiacambios: HistorialCambioItem[];
  seguimientosComerciales?: SeguimientoComercialTraza[];
}

export interface SeguimientoComercialTraza {
  id: number;
  tipo: string;
  descripcion: string;
  fecha: Date | string;
  resultado: string | null;
  origen: string;
  usuario: string | null;
}

export interface OrdenTrabajoDetalleModel {
  idDetalle: number;
  idOrdenTrabajo: number;
  idUnidad: string | null;
  listoParaAsignar: boolean;
  calibracionIniciada: boolean;
  certificadoCreado: boolean;
  item: number;
  tipoServicio: string;
  instrumento: string;
  fabricante: string | null;
  modelo: string | null;
  serie: string | null;
  codigoInventario: string | null;
  ubicacion: string | null;
  puntosCalibrar: string[];
  unidad: string | null;
  intervaloRango: string | null;
  resolucion: string | null;
  asignado: number | null;
  declaracionConformidad: boolean;
  limiteControlEMC: string | null;
  docEspecificacion: string | null;
  reglaDecision: string | null;
}

export interface OrdenTrabajoModel {
  idOrdenTrabajo: number;
  codigo: string;
  idCotizacion: number | null;
  idCliente: number | null;
  idOrdenTrabajoPadre: number | null;
  idOtRaiz: number | null;
  version: number;
  vigente: boolean;
  tieneHijas: boolean;
  certificadosPendientesRevision?: boolean;
  sitioCalibracion: string | null;
  correoCertificado: string | null;
  correoFactura: string | null;
  fechaLimiteFacturacion: Date | string | null;
  NIT: string | null;
  dirrecion: string | null;
  ciudad: string | null;
  esInternoUSC: boolean | null;
  esEnSitio: boolean | null;
  esLabPermanente: boolean | null;
  personaContacto: string | null;
  telefonoContacto: string | null;
  fechaCalibracion: Date | string | null;
  hora: Date | string | null;
  Razon_social: string | null;
  dirrecion_solcitante: string | null;
  personaContacto_solicitante: string | null;
  ciudad_solcitante: string | null;
  NIT_solicitante: string | null;
  telefonoContacto_solcitante: string | null;
  no_orden_trabajo: string | null;
  no_cotizacion: string | null;
  responsable: string | null;
  fecha_dilgenciamento: Date | string | null;
  requireAnexo: boolean | null;
  observaciones: string | null;
  estado: string | null;
  estadoRevision: string | null;
  motivoRechazo: string | null;
  createdAt: Date | string | null;
  estado_pago: string | null;
  alertamessag: string | null;
  cliente?: ClienteModel | null;
  cotizacion?: CotizacionModel | null;
  instrumentos?: OrdenTrabajoDetalleModel[];
  tecnicosInstrumentos?: Array<{
    item: number;
    instrumento: string;
    nombreTecnico: string;
  }>;
}

export interface RecepcionEquipoDetalleModel {
  idInstrumento: number;
  idRecepcion: number;
  item?: number | null;
  idUnidad?: string | null;
  instrumento: string;
  marca: string | null;
  modelo: string | null;
  serie: string | null;
  codigoInventario: string | null;
  resolucion: string | null;
  sensorInt?: boolean;
  sensorExt?: boolean;
  tipoSensorTemp: string | null;
  estadoIBC: unknown | null;
  estampilla: string | null;
  observaciones: string | null;
  estadoCalibracion?: string | null;
  motivoNoCalibrable?: string | null;
  calibracionIniciada?: boolean;
  certificadoAprobado?: boolean;
}

export interface RecepcionEquipoModel {
  idRecepcion: number;
  codigo: string;
  idCotizacion: number | null;
  idOrdenTrabajo: number | null;
  idRecepcionRaiz: number | null;
  version: number;
  vigente: boolean;
  solicitante: string;
  nombreEntrega: string | null;
  sitioCalibracion: string;
  fechaRecepcion: Date | string;
  fechaSalida: Date | string | null;
  nombreRecibe: string | null;
  nombreEmpaca: string | null;
  nombreCalibra: string | null;
  nombreRecibeServicio: string | null;
  accesorios: string | null;
  pruebasCompletas: boolean;
  observacionesPruebas: string | null;
  estado: string;
  createdAt: Date | string;
  instrumentos: RecepcionEquipoDetalleModel[];
  cotizacion?: CotizacionModel | null;
  ordenTrabajo?: OrdenTrabajoModel | null;
  documentos?: DocumentoModel[];
}

export interface CalibracionModel {
  idCalibracion: number;
  idInstrumento: number;
  idTecnico: number;
  datosTecnicos: unknown;
  observaciones: string | null;
  createdAt: Date | string;
}

export interface CertificadoSelloModel {
  idCertificado: number;
  idSello: number;
}

export interface CertificadoModel {
  idCertificado: number;
  codigo: string;
  idCalibracion: number;
  idDocumento: number;
  estadoRevision?: string;
  motivoRechazo?: string | null;
  idPlantillaSello?: number | null;
  sellos: CertificadoSelloModel[];
}

export interface DocumentChunkModel {
  idChunk: number;
  idDocumento: number;
  contenido: string;
  embedding: unknown | null;
}

export interface ParametroSistemaModel {
  idParametro: number;
  clave: string;
  codigoScript: string | null;
  frecuencia: string;
  expresionCron: string | null;
  proximaEjecucion: Date | string | null;
  ultimaEjecucion: Date | string | null;
}

export interface SelloModel {
  idSello: number;
  nombre: string;
  idDocumento: number;
  estado: boolean;
}

export interface FacturaModel {
  idFactura: number;
  numero: string;
  idOrdenTrabajo: number | null;
  idCliente: number | null;
  idDocumento: number | null;
  fecha: Date | string;
  valor: number | string;
  estado: string;
  observacion: string | null;
  ordenTrabajo?: OrdenTrabajoModel | null;
  cliente?: ClienteModel | null;
}

export interface SeguimientoComercialModel {
  idSeguimiento: number;
  idCotizacion: number;
  tipo: string;
  descripcion: string;
  fechaGestion: Date | string;
  proximaGestion: Date | string | null;
  resultado: string | null;
  idUsuario: number | null;
  createdAt: Date | string;
  origen: "MANUAL" | "SISTEMA";
  eliminadoAt?: Date | string | null;
  usuario?: { idUsuario: number; nombreCompleto: string; correo: string } | null;
}

export interface TramiteModel {
  idTramite: number;
  codigoTramite: string;
  idCliente: number | null;
  estadoFlujo: string;
  createdAt: Date | string;
}

export type UsuarioConRol = UsuarioModel & {
  rolnombre: string;
};
