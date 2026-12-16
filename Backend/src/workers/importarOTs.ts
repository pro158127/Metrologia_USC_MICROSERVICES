import { filtroPrecioVigente } from '../services/vigencia-tarifa.service.js';
import { PrismaClient } from '@prisma/client';
import exceljs from 'exceljs';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pipeline } from 'stream/promises';
import { s3Client, BUCKET_NAME } from '../lib/s3Client.js';
import {
  GetObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { generarConsecutivo } from '../services/consecutivo.service.js';
import {
  splitHeterogeneousOT,
  InstrumentoResuelto,
  SitioCalibracion,
} from '../services/ot-split.service.js';
import { reimportarFamiliaOTVersionada } from '../services/ot-versionado.service.js';
import { Worker, Job, UnrecoverableError } from 'bullmq';
import { getRedisConnection, IMPORTAR_QUEUE } from '../lib/queue/queue.js';
import { registrarGeneracionPendiente, type SolicitudGeneracion } from '../services/generacion-pendiente.service.js';
import { normalizarServicioCotizado } from '../services/cotizacion-sync.service.js';
import { sincronizarOTMaestraDesdeRecepcion } from '../services/recepcion-ot-sync.service.js';
import { randomUUID } from 'node:crypto';
import { buscarNombresImportados, cotizacionAdmiteImportacionVinculada, normalizarNombreImportado as normalizar } from '../services/importacion-cotizacion.service.js';
import { validarClienteActivoParaOperacion } from '../services/cliente-operacion.service.js';
import { registrarBitacora } from '../services/bitacora.service.js';
import { leerLibroParaImportarOT } from '../lib/xlsx-import-reader.js';

const prisma = new PrismaClient();

interface ImportarOTEPayload {
  s3KeyTemp: string;
  mappingConfig: any;
  id_cotizacion?: number;
  idUsuario: number;
  id_job: string;
  tipoFlujo?: 'estandar' | 'inverso';
  clientIp?: string;
}

type ExtractedScalar = string | number | boolean | Date | null;

interface ExtractedInstrument {
  idUnidad?: string | null;
  item?: string | number | null;
  tipo_servicio?: string | null;
  instrumento: string;
  fabricante?: string | null;
  modelo?: string | null;
  serie?: string | null;
  codigo_interno?: string | null;
  ubicacion?: string | null;
  puntos_calibracion?: string[];
  unidad?: string | null;
  intervalo_medicion?: string | null;
  resolucion_division?: string | null;
  declaracion_conformidad?: boolean;
  emp_ajuste_control?: string | null;
  emp_limite_control?: string | null;
  documento_especificacion?: string | null;
  regla_decision?: string | null;
  tarifa_id?: number;
  magnitud_real?: string | null;
  tipo_servicio_real?: string | null;
  valor_estimado?: number;
  sitio?: string | null;
  norma_tarifa?: string | null;
  instrumento_tarifa?: string | null; // nombre oficial de la tarifa resuelta
}

interface ExtractedData {
  escalares: Record<string, ExtractedScalar>;
  tablas: ExtractedInstrument[];
}

function cleanString(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  // ExcelJS puede entregar celdas como objetos (fórmula, texto enriquecido o
  // hipervínculo). Hay que resolverlas a texto plano para no guardar "[object Object]".
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if ('result' in obj && obj.result !== undefined) return cleanString(obj.result);
    if (Array.isArray(obj.richText)) {
      const joined = obj.richText
        .map((r) => (r && typeof r === 'object' && 'text' in r ? String((r as any).text) : ''))
        .join('');
      const out = joined.trim();
      return out === '' ? null : out;
    }
    if ('text' in obj && obj.text !== undefined) return cleanString(obj.text);
    if ('hyperlink' in obj && obj.hyperlink !== undefined && obj.text === undefined) {
      return cleanString(obj.hyperlink);
    }
  }

  const text = String(value).trim();
  return text === '' ? null : text;
}

function normalizeBoolean(value: unknown): boolean | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;

  const text = String(value).trim().toLowerCase();
  if (['true', 'verdadero', 'sí', 'si', 's', 'yes', 'y', '1', 'x'].includes(text)) return true;
  if (['false', 'falso', 'no', 'n', '0'].includes(text)) return false;
  return null;
}

function normalizeDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;

  // ExcelJS puede entregar un objeto rich value para algunas celdas.
  if (typeof value === 'object' && value && 'result' in value) {
    return normalizeDate((value as any).result);
  }

  const date = new Date(value as any);
  return Number.isNaN(date.getTime()) ? null : date;
}

function readScalarValue(cell: exceljs.Cell, dataType?: string): ExtractedScalar {
  const raw = cell.value;

  switch (String(dataType || 'STRING').toUpperCase()) {
    case 'BOOLEAN':
      return normalizeBoolean(raw);
    case 'DATE':
      return normalizeDate(raw);
    case 'NUMBER': {
      if (raw === null || raw === undefined || raw === '') return null;
      const number = Number(raw);
      return Number.isFinite(number) ? number : null;
    }
    case 'STRING':
    default:
      return cleanString(raw);
  }
}

function cellText(cell: exceljs.Cell): string | null {
  return cleanString(cell.value);
}

function cellToArray(cell: exceljs.Cell): string[] {
  const value = cell.value;
  if (value === null || value === undefined || value === '') return [];

  if (Array.isArray(value)) {
    return value
      .map((item) => cleanString(item))
      .filter((item): item is string => Boolean(item));
  }

  const text = cleanString(value);
  if (!text) return [];

  return text
    .split(/[,;\n|]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function readColumnsList(row: exceljs.Row, columnsList: string[]): string[] {
  const result: string[] = [];

  for (const column of columnsList) {
    const values = cellToArray(row.getCell(column));
    result.push(...values);
  }

  return result;
}

function readMappedRow(
  row: exceljs.Row,
  columns: any[],
): Record<string, string | string[] | boolean | number | null> {
  const result: Record<string, any> = {};

  for (const mapping of columns || []) {
    if (Array.isArray(mapping.columnsList)) {
      result[mapping.key] = readColumnsList(row, mapping.columnsList);
      continue;
    }

    if (mapping.column) {
      const cell = row.getCell(mapping.column);
      const raw = cell.value;

      // Los campos de tabla no tienen dataType en el mapping actual.
      // Se conserva el valor como texto salvo booleanos reconocibles.
      result[mapping.key] = cleanString(raw);
    }
  }

  return result;
}

function isInstrumentRowEmpty(row: exceljs.Row, columns: any[]): boolean {
  const instrumentColumn = columns?.find((column) => column.key === 'instrumento')?.column;
  if (instrumentColumn && cleanString(row.getCell(instrumentColumn).value)) return false;

  // Si no hay instrumento, consideramos vacía la fila cuando no hay ningún dato mapeado.
  return !(columns || []).some((mapping) => {
    if (mapping.column) return Boolean(cleanString(row.getCell(mapping.column).value));
    if (Array.isArray(mapping.columnsList)) {
      return mapping.columnsList.some((column: string) => Boolean(cleanString(row.getCell(column).value)));
    }
    return false;
  });
}

function normalizeInstrument(raw: Record<string, any>, tableKey: string): ExtractedInstrument | null {
  const instrumento = cleanString(raw.instrumento);
  if (!instrumento) return null;

  const puntos = Array.isArray(raw.puntos_calibracion)
    ? raw.puntos_calibracion
    : [];

  const declaracion = normalizeBoolean(raw.declaracion_conformidad);

  return {
    item: raw.item ?? null,
    instrumento,
    // El mapping principal usa fabricante y el anexo usa marca.
    fabricante: cleanString(raw.fabricante ?? raw.marca),
    modelo: cleanString(raw.modelo),
    serie: cleanString(raw.serie),
    codigo_interno: cleanString(raw.codigo_interno),
    ubicacion: cleanString(raw.ubicacion),
    puntos_calibracion: puntos,
    unidad: cleanString(raw.unidad),
    intervalo_medicion: cleanString(raw.intervalo_medicion),
    resolucion_division: cleanString(raw.resolucion_division),
    declaracion_conformidad: declaracion ?? false,
    emp_ajuste_control: cleanString(raw.emp_ajuste_control),
    emp_limite_control: cleanString(raw.emp_limite_control),
    documento_especificacion: cleanString(raw.documento_especificacion),
    regla_decision: cleanString(raw.regla_decision),
    // El anexo no trae tipo_servicio; se resolverá desde tarifas.
    tipo_servicio: cleanString(raw.tipo_servicio),
    // Sitio por fila (opcional en el mapping; si no viene se resuelve luego).
    sitio: cleanString(raw.sitio ?? raw.sitio_calibracion ?? raw.lugar_calibracion),
    tarifa_id: undefined,
    magnitud_real: null,
    tipo_servicio_real: null,
    valor_estimado: 0,
  };
}

function combineDateAndTime(dateValue: unknown, timeValue: unknown): Date | null {
  const date = normalizeDate(dateValue);
  if (!date) return null;

  const time = cleanString(timeValue);
  if (!time) return date;

  const match = time.match(/^(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!match) return date;

  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const second = Number(match[3] || 0);
  const meridiem = match[4]?.toUpperCase();

  if (meridiem === 'PM' && hour < 12) hour += 12;
  if (meridiem === 'AM' && hour === 12) hour = 0;

  if (hour > 23 || minute > 59 || second > 59) return date;

  const result = new Date(date);
  result.setHours(hour, minute, second, 0);
  return result;
}

function parseExcelDateOrNull(value: unknown): Date | null {
  return normalizeDate(value);
}

async function extractByMapping(
  workbook: exceljs.Workbook,
  mappingConfig: any,
): Promise<ExtractedData> {
  const datosExtraidos: ExtractedData = {
    escalares: {},
    tablas: [],
  };

  const scalars = mappingConfig?.mappings?.scalars || [];

  for (const scalar of scalars) {
    const sheet = workbook.getWorksheet(scalar.sheet || 1);
    if (!sheet) {
      throw new Error(`La hoja '${scalar.sheet}' configurada para '${scalar.key}' no existe.`);
    }

    datosExtraidos.escalares[scalar.key] = readScalarValue(
      sheet.getCell(scalar.cell),
      scalar.dataType,
    );
  }

  const tables = mappingConfig?.mappings?.tables || [];

  for (const tableConfig of tables) {
    const sheet = workbook.getWorksheet(tableConfig.sheet || 1);
    if (!sheet) {
      throw new Error(`La hoja '${tableConfig.sheet}' configurada para la tabla '${tableConfig.key}' no existe.`);
    }

    const startRow = Number(tableConfig.startRow);
    const endRow = Number(tableConfig.endRow);

    if (!Number.isInteger(startRow) || !Number.isInteger(endRow) || startRow > endRow) {
      throw new Error(`Rango inválido en la tabla '${tableConfig.key}': ${tableConfig.startRow}-${tableConfig.endRow}.`);
    }

    for (let rowNumber = startRow; rowNumber <= endRow; rowNumber++) {
      const row = sheet.getRow(rowNumber);

      if (isInstrumentRowEmpty(row, tableConfig.columns)) continue;

      const rawRow = readMappedRow(row, tableConfig.columns);
      const instrument = normalizeInstrument(rawRow, tableConfig.key);

      if (instrument) {
        datosExtraidos.tablas.push(instrument);
      }
    }
  }

  if (datosExtraidos.tablas.length === 0) {
    throw new Error('No se encontraron instrumentos en ninguna de las tablas configuradas.');
  }

  return datosExtraidos;
}

function getString(data: ExtractedData, key: string): string | null {
  return cleanString(data.escalares[key]);
}

function getBoolean(data: ExtractedData, key: string, defaultValue = false): boolean {
  const value = normalizeBoolean(data.escalares[key]);
  return value ?? defaultValue;
}

function getDate(data: ExtractedData, key: string): Date | null {
  return parseExcelDateOrNull(data.escalares[key]);
}

function decimalOrZero(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

// ============================================================================
// CONFIGURACIÓN DEL MATCH DE TARIFAS
// ============================================================================

/**
 * true  = un instrumento sin tarifa / sin precio / ambiguo detiene el import (comportamiento anterior).
 * false = las filas sin tarifa o precio quedan con valor 0 y una advertencia.
 */
const ESTRICTO_TARIFAS = false;

/**
 * true  = en el flujo 2, si las cantidades del archivo no cuadran con la cotización, se detiene.
 * false = solo deja una advertencia. OJO: el split borra y recrea los detalles de la OT existente;
 *         con false, un archivo distinto sobre la misma cotización sobrescribe esos detalles.
 */
const BLOQUEAR_DISCREPANCIA_COTIZACION = true;

// ============================================================================
// NORMALIZACIÓN Y RESOLUCIÓN DE TARIFAS (sin tocar la BD)
// ============================================================================

const normalizarServicioImportado = (servicio: string): string =>
  normalizarServicioCotizado(normalizar(servicio)).replace(/^calibracion +/, '');

type CriterioFamilia = 'presion' | 'masa' | 'digital_analogico';

interface FamiliaTarifa {
  clave: string; // identifica la familia al comparar contra la cotización
  aliasOT: string[]; // nombres cortos del desplegable de la OT
  prefijosTarifa: string[]; // cómo empiezan los nombres en la tabla de tarifas
  criterio: CriterioFamilia; // cómo elegir entre las filas de la familia
}

const FAMILIAS: FamiliaTarifa[] = [
  {
    clave: 'familia:manometros',
    aliasOT: ['Manómetro analógico o digital'],
    prefijosTarifa: ['Manómetros analógicos y digitales'],
    criterio: 'presion',
  },
  {
    clave: 'familia:pesaje',
    aliasOT: ['Instrumentos de pesaje de funcionamiento no automático'],
    prefijosTarifa: ['Instrumentos de pesaje de funcionamiento no automático'],
    criterio: 'masa',
  },
  {
    clave: 'familia:termometros',
    aliasOT: ['Termómetro digital o analógico'],
    prefijosTarifa: ['Termómetros digitales', 'Termómetros de indicación analógica'],
    criterio: 'digital_analogico',
  },
  {
    clave: 'familia:termohigrometros',
    aliasOT: ['Termohigrómetro Digital o Analógico'],
    prefijosTarifa: ['Termohigrómetros / Analógicos', 'Termohigrómetros / Digitales'],
    criterio: 'digital_analogico',
  },
];

const FAMILIAS_N = FAMILIAS.map((f) => ({
  ...f,
  alias: f.aliasOT.map(normalizar),
  prefijos: f.prefijosTarifa.map(normalizar),
}));

/** Clave de comparación: todas las filas de una familia cuentan como un solo instrumento. */
const familiaDe = (nombre?: string | null): string => {
  const n = normalizar(nombre);
  const f = FAMILIAS_N.find((x) => x.alias.includes(n) || x.prefijos.some((p) => n.startsWith(p)));
  return f?.clave ?? n;
};

// ---------------------------------------------------------------------------
// Lectura de rangos (presión -> psi, masa -> g)
// ---------------------------------------------------------------------------
interface Dominio {
  factores: Record<string, number>; // unidad -> unidad base
  regexUnidad: RegExp;
}

const DOMINIO_PRESION: Dominio = {
  factores: {
    psi: 1,
    bar: 14.5037738,
    mbar: 0.0145037738,
    kpa: 0.145037738,
    mpa: 145.037738,
    pa: 0.000145037738,
    mmhg: 0.0193368,
    inhg: 0.491154,
    'kgf/cm2': 14.2233,
    'kg/cm2': 14.2233,
    cmh2o: 0.0142233,
  },
  regexUnidad: /(?<![a-z])(kgf\/cm[2²]|kg\/cm[2²]|cm\s?h2o|mmhg|inhg|mbar|psi|bar|kpa|mpa|pa)(?![a-z])/i,
};

const DOMINIO_MASA: Dominio = {
  factores: { mg: 0.001, g: 1, kg: 1000, lb: 453.592 },
  regexUnidad: /(?<![a-z])(kg|mg|lb|g)(?![a-z])/i,
};

const canonUnidad = (u?: string | null): string =>
  (u ?? '').toLowerCase().replace(/\s+/g, '').replace('²', '2');

/** "1.000" -> 1000, "1,5" -> 1.5, "0.250" -> 0.25 */
function parseNumero(token: string): number | null {
  let t = token.replace(/\s/g, '');
  const tienePunto = t.includes('.');
  const tieneComa = t.includes(',');

  if (tienePunto && tieneComa) {
    const dec = t.lastIndexOf('.') > t.lastIndexOf(',') ? '.' : ',';
    const mil = dec === '.' ? ',' : '.';
    t = t.split(mil).join('').replace(dec, '.');
  } else if (tienePunto || tieneComa) {
    const sep = tienePunto ? '.' : ',';
    const partes = t.split(sep);
    const esMiles =
      partes.length > 2 ||
      (partes.length === 2 && /^\d{3}$/.test(partes[1]) && /^-?[1-9]\d{0,2}$/.test(partes[0]));
    t = esMiles ? partes.join('') : t.replace(sep, '.');
  }

  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Rango del instrumento en la unidad base del dominio, o null si no se puede leer. */
function extraerRango(
  unidad: string | null | undefined,
  intervalo: string | null | undefined,
  dom: Dominio,
): { min: number; max: number } | null {
  const texto = intervalo ?? '';
  if (!texto.trim()) return null;

  // Unidad: la celda "unidad" o, si falta/no se reconoce, la escrita dentro del intervalo.
  let u = canonUnidad(unidad);
  if (!dom.factores[u]) {
    const m = texto.match(dom.regexUnidad);
    u = m ? canonUnidad(m[0]) : '';
  }
  const factor = dom.factores[u];
  if (!factor) return null;

  const limpio = texto
    .replace(new RegExp(dom.regexUnidad.source, 'gi'), ' ')
    // un guion entre dos números es separador de rango, no signo: "0-100" -> "0 a 100"
    .replace(/(\d)\s*[-–—]\s*(?=[-\d])/g, '$1 a ');

  const nums = (limpio.match(/(?<![\d.,])-?\d+(?:[.,]\d+)*/g) ?? [])
    .map(parseNumero)
    .filter((n): n is number => n !== null);
  if (nums.length === 0) return null;

  return { min: Math.min(...nums) * factor, max: Math.max(...nums) * factor };
}

/** Lee "(0 psi < p ≤ 50 psi)" del nombre de la tarifa, en psi. */
function rangoTarifaPresion(nombre: string): { lo: number; hi: number } | null {
  const m = normalizar(nombre).match(
    /\(\s*(-?\d+(?:[.,]\d+)?)\s*psi\s*[<≤]\s*p\s*≤\s*(-?\d+(?:[.,]\d+)?)\s*psi\s*\)/,
  );
  if (!m) return null;
  const lo = parseNumero(m[1]);
  const hi = parseNumero(m[2]);
  return lo === null || hi === null ? null : { lo, hi };
}

/** Lee "220 g < m ≤ 5000 g" / "5000 g < m ≤ 34 kg" del nombre de la tarifa, en gramos. */
function rangoTarifaMasa(nombre: string): { lo: number; hi: number } | null {
  const m = normalizar(nombre).match(
    /(\d+(?:[.,]\d+)?)\s*(kg|mg|g)\s*<\s*m\s*≤\s*(\d+(?:[.,]\d+)?)\s*(kg|mg|g)/,
  );
  if (!m) return null;
  const lo = parseNumero(m[1]);
  const hi = parseNumero(m[3]);
  const fLo = DOMINIO_MASA.factores[m[2]];
  const fHi = DOMINIO_MASA.factores[m[4]];
  return lo === null || hi === null ? null : { lo: lo * fLo, hi: hi * fHi };
}

// ---------------------------------------------------------------------------
// Elección entre varias filas de una misma familia
// ---------------------------------------------------------------------------
interface ItemParaTarifa {
  instrumento: string;
  unidad?: string | null;
  intervalo_medicion?: string | null;
  fabricante?: string | null;
  modelo?: string | null;
  resolucion_division?: string | null;
  documento_especificacion?: string | null;
}

interface ResultadoTarifa<T> {
  tarifa: T | null;
  advertencia?: string;
  motivo?: string;
}

const nombresCortos = <T extends { Instrumento: string }>(c: T[]): string =>
  c.map((x) => x.Instrumento.replace(/\s+/g, ' ').trim().slice(0, 60)).join(' | ');

function elegirPorRango<T extends { Instrumento: string }>(
  candidatas: T[],
  rango: { min: number; max: number } | null,
  leerTarifa: (nombre: string) => { lo: number; hi: number } | null,
  unidadBase: string,
): ResultadoTarifa<T> {
  const conRango = candidatas
    .map((t) => ({ t, r: leerTarifa(t.Instrumento) }))
    .filter((x): x is { t: T; r: { lo: number; hi: number } } => x.r !== null);

  if (conRango.length < 2) {
    return { tarifa: null, motivo: `Ambiguo: coincide con ${candidatas.length} tarifas (${nombresCortos(candidatas)})` };
  }

  // Sin rango legible en la OT: la de menor rango positivo, con advertencia.
  if (!rango) {
    return {
      tarifa: (conRango.find((x) => x.r.hi > 0) ?? conRango[0]).t,
      advertencia: 'rango de medición ilegible o vacío en la OT; se usó la tarifa de menor rango',
    };
  }

  const v = rango.max; // límite superior del instrumento
  const hit =
    v <= 0
      ? conRango.find((x) => x.r.hi <= 0) // p. ej. manómetro de vacío
      : conRango.find((x) => v > x.r.lo && v <= x.r.hi);

  if (!hit) {
    return { tarifa: null, motivo: `Rango fuera de las tarifas (máximo ${v.toFixed(1)} ${unidadBase})` };
  }
  return { tarifa: hit.t };
}

function elegirDigitalAnalogico<T extends { Instrumento: string }>(
  candidatas: T[],
  item: ItemParaTarifa,
): ResultadoTarifa<T> {
  // No se mira item.instrumento: el nombre del desplegable dice "digital o analógico".
  const texto = normalizar(
    [item.fabricante, item.modelo, item.resolucion_division, item.documento_especificacion].join(' '),
  );
  const dice = { analog: /analog/.test(texto), digital: /digital/.test(texto) };

  const tipoDe = (t: T): 'analogico' | 'digital' | null => {
    const n = normalizar(t.Instrumento);
    if (/analog/.test(n) && !/digital/.test(n)) return 'analogico';
    if (/digital/.test(n) && !/analog/.test(n)) return 'digital';
    return null;
  };

  const buscar = (tipo: 'analogico' | 'digital') => candidatas.find((t) => tipoDe(t) === tipo);

  if (dice.analog !== dice.digital) {
    const hit = buscar(dice.analog ? 'analogico' : 'digital');
    if (hit) return { tarifa: hit };
  }

  const porDefecto = buscar('digital') ?? candidatas[0];
  return {
    tarifa: porDefecto,
    advertencia: 'no se pudo saber si es digital o analógico (fabricante/modelo/resolución no lo dicen); se asumió digital',
  };
}

/**
 * 1) nombre exacto normalizado  2) alias de la OT / prefijo  3) si hay varias filas, criterio de la familia.
 * `tarifas` debe venir ordenado por ID_TARIFA asc.
 */
function buscarTarifa<T extends { Instrumento: string; TIPO_SERVICIO: string }>(
  tarifas: T[],
  item: ItemParaTarifa & { tipo_servicio?: string | null },
): ResultadoTarifa<T> {
  const n = normalizar(item.instrumento);
  if (!n) return { tarifa: null, motivo: 'El instrumento no tiene un nombre válido' };
  const equivalentes = buscarNombresImportados(n, tarifas, (tarifa) => tarifa.Instrumento);
  const familia = FAMILIAS_N.find((f) => f.alias.includes(n));
  const porNombre = equivalentes.length > 0 ? equivalentes : familia
    ? tarifas.filter((t) => familia.prefijos.some((p) => normalizar(t.Instrumento).startsWith(p)))
    : tarifas.filter((t) => normalizar(t.Instrumento).startsWith(n));
  const servicio = item.tipo_servicio?.trim();
  const candidatas = servicio ? porNombre.filter((tarifa) =>
    normalizarServicioImportado(tarifa.TIPO_SERVICIO) === normalizarServicioImportado(servicio)) : porNombre;
  const fam = equivalentes.length === 0 ? familia : undefined;

  if (candidatas.length === 0) return { tarifa: null, motivo: porNombre.length > 0
    ? `No existe tarifa para el tipo de servicio ${servicio}` : 'No existe en la matriz de tarifas' };
  if (candidatas.length === 1) return { tarifa: candidatas[0] };

  if (fam?.criterio === 'presion') {
    return elegirPorRango(
      candidatas,
      extraerRango(item.unidad, item.intervalo_medicion, DOMINIO_PRESION),
      rangoTarifaPresion,
      'psi',
    );
  }
  if (fam?.criterio === 'masa') {
    return elegirPorRango(
      candidatas,
      extraerRango(item.unidad, item.intervalo_medicion, DOMINIO_MASA),
      rangoTarifaMasa,
      'g',
    );
  }
  if (fam?.criterio === 'digital_analogico') {
    return elegirDigitalAnalogico(candidatas, item);
  }

  // Varias coincidencias y sin criterio (texto libre del cliente).
  const motivo = `Ambiguo: coincide con ${candidatas.length} tarifas (${nombresCortos(candidatas)})`;
  return { tarifa: null, motivo };
}

interface PublicacionImportada {
  idOtFinal: number;
  codigoOTFinal: string;
  tablasImportadas: number;
  advertencias: string[];
}

async function publicarImportacion(payload: ImportarOTEPayload, publicacion: PublicacionImportada) {
  const { s3KeyTemp, id_job, idUsuario, mappingConfig } = payload;
  const { idOtFinal, codigoOTFinal, tablasImportadas, advertencias } = publicacion;
  const s3KeyDefinitiva = `importaciones_ote/${id_job}/${codigoOTFinal}.xlsx`;
  await s3Client.send(new CopyObjectCommand({
    Bucket: BUCKET_NAME, CopySource: `${BUCKET_NAME}/${s3KeyTemp}`, Key: s3KeyDefinitiva,
  }));
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "ID_ORDEN_TRABAJO" FROM ordenes_trabajo WHERE "ID_ORDEN_TRABAJO" = ${idOtFinal} FOR UPDATE`;
      let documentoId: number;
      let nuevaVersionNum = 1;

      const docExistente = await tx.documentos.findFirst({
        where: {
          ID_ORDEN_TRABAJO_FK: idOtFinal,
          RUTA_URL: { startsWith: "importaciones_ote/" },
        },
      });

      if (docExistente) {
        documentoId = docExistente.ID_DOCUMENTO;

        const ultimaVersion = await tx.version_documentos.findFirst({
          where: {
            ID_DOCUMENTO_FK: documentoId,
          },
          orderBy: {
            VERSION: 'desc',
          },
        });

        nuevaVersionNum = ultimaVersion ? ultimaVersion.VERSION + 1 : 1;

        await tx.documentos.update({
          where: {
            ID_DOCUMENTO: documentoId,
          },
          data: {
            NOMBRE: codigoOTFinal,
            RUTA_URL: s3KeyDefinitiva,
            ID_COTIZACION_FK: null,
            ID_ORDEN_TRABAJO_FK: idOtFinal,
            ID_RECEPCION_FK: null,
            ID_PLANTILLA_FK: null,
            ordenPagoId: null,
          },
        });
      } else {
        const nuevoDoc = await tx.documentos.create({
          data: {
            NOMBRE: codigoOTFinal,
            RUTA_URL: s3KeyDefinitiva,
            PROVEEDOR: 'AWS_S3',
            MIME_TYPE:
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            ID_ORDEN_TRABAJO_FK: idOtFinal,
          },
        });

        documentoId = nuevoDoc.ID_DOCUMENTO;
      }

      await tx.version_documentos.create({
        data: {
          ID_DOCUMENTO_FK: documentoId,
          VERSION: nuevaVersionNum,
          RUTA_URL: s3KeyDefinitiva,
          usuario_fk: idUsuario,
          content_json: {
            excel: s3KeyDefinitiva,
            mappingVersion: mappingConfig?.version ?? null,
            templateId: mappingConfig?.templateId ?? null,
            templateType: mappingConfig?.templateType ?? null,
            tablasImportadas: tablasImportadas,
          },
        },
      });

      await tx.quote.update({
        where: {
          id: id_job,
        },
        data: {
          status: 'COMPLETED',
          fileUrl: s3KeyDefinitiva,
          data: { advertencias },
        },
      });

  });
  await eliminarTemporalImportacion(s3KeyTemp);
  return { success: true, fileUrl: s3KeyDefinitiva, advertencias };
}

async function eliminarTemporalImportacion(key: string) {
  await s3Client.send(new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: key }))
    .catch((error) => console.warn('[import-worker] No se pudo eliminar el origen temporal', { key, error }));
}

export async function importarOrdenTrabajoExcel(payload: ImportarOTEPayload) {
  const { s3KeyTemp, mappingConfig, id_cotizacion, idUsuario, id_job } = payload;
  const rutaArchivoLocal = path.join(os.tmpdir(), `import-ote-${randomUUID()}.xlsx`);

  let codigoOTFinal = '';

  let puntoDePublicacion: PublicacionImportada | undefined;
  try {
    const anterior = await prisma.quote.findUniqueOrThrow({ where: { id: id_job } });
    if (anterior.status === 'COMPLETED') {
      await eliminarTemporalImportacion(s3KeyTemp);
      return { success: true, fileUrl: anterior.fileUrl };
    }
    puntoDePublicacion = (anterior.data as { publicacion?: PublicacionImportada } | null)?.publicacion;
    if (puntoDePublicacion) return await publicarImportacion(payload, puntoDePublicacion);

    await prisma.quote.update({
      where: { id: id_job },
      data: { status: 'PROCESSING' },
    });

    const s3Response = await s3Client.send(
      new GetObjectCommand({ Bucket: BUCKET_NAME, Key: s3KeyTemp }),
    );

    if (!s3Response.Body) throw new Error('Archivo vacío en almacenamiento de objetos');

    await pipeline(s3Response.Body as any, fs.createWriteStream(rutaArchivoLocal));

    const archivoExcel = await fs.promises.readFile(rutaArchivoLocal);
    const workbook = await leerLibroParaImportarOT(archivoExcel);

    // ================================================================
    // 1. EXTRAER EL EXCEL SEGÚN EL mappingConfig REAL
    // ================================================================
    const datosExtraidos = await extractByMapping(workbook, mappingConfig);

    // El mapping contiene fecha + hora separadas.
    const fechaCalibracion = getDate(datosExtraidos, 'calib_fecha');
    const horaCalibracion = combineDateAndTime(
      datosExtraidos.escalares['calib_fecha'],
      datosExtraidos.escalares['calib_hora'],
    );

    // ================================================================
    // 2. VALIDAR USUARIO QUE QUEDARÁ COMO ASIGNADO
    // ================================================================
    const usuario = await prisma.usuarios.findUnique({
      where: { ID_USUARIO_AUTO_INCREMENT: idUsuario },
      select: { ID_USUARIO_AUTO_INCREMENT: true },
    });

    if (!usuario) {
      throw new Error(`El usuario '${idUsuario}' no existe y no puede asignarse a los instrumentos.`);
    }

    let isCotizacionNueva = false;
    let idCotizacionFinal = id_cotizacion;
    let codigoCotizacionFinal = '';

    let idOtFinal = 0;
    let sinCambios = false;
    let esReimportacion = false;

    const otsProcesadas: { id: number; codigo: string; esNueva: boolean }[] = [];
    const advertencias: string[] = [];
    const recepcionesProcesadas: { id: number; codigo: string; esNueva: boolean }[] = [];

    await prisma.$transaction(async (tx) => {
      if (id_cotizacion != null) {
        await tx.$queryRaw`SELECT "ID_COTIZACION" FROM cotizaciones WHERE "ID_COTIZACION" = ${id_cotizacion} FOR UPDATE`;
      }
      // ==============================================================
      // 3. CLIENTE
      //    Se resuelve por el NIT del SOLICITANTE (solicitante_nit), no por
      //    cert_nit: el dato del solicitante es el que el archivo OTE trae de
      //    forma fiable y evita falsos rechazos por formato/ausencia de cert_nit.
      // ==============================================================
      const nitLimpio = getString(datosExtraidos, 'solicitante_nit');

      if (!nitLimpio) {
        throw new Error('El documento no contiene un NIT del solicitante en la celda configurada.');
      }

      const cliente = await tx.clientes.findFirst({
        where: {
          status: 'ACTIVO',
          NIT: {
            equals: nitLimpio,
            mode: 'insensitive',
          },
        },
      });

      if (!cliente) {
        throw new Error(
          `Validación fallida: El cliente con NIT '${nitLimpio}' no existe en el sistema.`,
        );
      }

      // ==============================================================
      // 4. VALIDACIÓN DE TARIFAS (solo Flujo 1, sin cotización vinculada).
      //    En Flujo 2 el nombre/tipo/magnitud/precio salen de la cotización.
      // ==============================================================
      if (!idCotizacionFinal) {
      const tarifasActivas = await tx.tarifas.findMany({
        where: { ESTADO: 'ACTIVO' },
        include: {
          historial_tarifas: {
            where: filtroPrecioVigente(),
            orderBy: { FECHA_INICIO: 'desc' },
            take: 1,
          },
        },
        orderBy: { ID_TARIFA: 'asc' },
      });

      const instrumentosSinTarifa: {
        item: string | number | null | undefined;
        instrumento: string;
        motivo: string;
      }[] = [];

      for (const item of datosExtraidos.tablas) {
        const etiqueta = `Ítem ${item.item ?? '?'} (${item.instrumento})`;
        const { tarifa, advertencia, motivo } = buscarTarifa(tarifasActivas, item);

        if (!tarifa) {
          const m = motivo ?? 'No existe en la matriz de tarifas';
          if (ESTRICTO_TARIFAS) {
            instrumentosSinTarifa.push({
              item: item.item ?? null,
              instrumento: item.instrumento,
              motivo: m,
            });
          } else {
            advertencias.push(`${etiqueta}: ${m}. Se importó sin tarifa y con valor 0.`);
          }
          continue;
        }

        if (advertencia) advertencias.push(`${etiqueta}: ${advertencia}`);

        item.tarifa_id = tarifa.ID_TARIFA;
        item.instrumento_tarifa = tarifa.Instrumento;
        item.magnitud_real = tarifa.MAGNITUD;
        item.norma_tarifa = tarifa.Norma;
        item.tipo_servicio_real = tarifa.TIPO_SERVICIO;
        item.tipo_servicio = item.tipo_servicio_real;

        const vigente = tarifa.historial_tarifas[0];
        if (!vigente) {
          if (ESTRICTO_TARIFAS) {
            instrumentosSinTarifa.push({
              item: item.item ?? null,
              instrumento: item.instrumento,
              motivo: 'Sin precio vigente en su historial de tarifas',
            });
          } else {
            advertencias.push(`${etiqueta}: la tarifa no tiene precio vigente. Se importó con valor 0.`);
          }
          continue;
        }

        item.valor_estimado = Number(vigente.PRECIO_U);
      }

      if (instrumentosSinTarifa.length > 0) {
        throw new Error(
          `Validación de tarifas fallida para ${instrumentosSinTarifa.length} instrumento(s): ${JSON.stringify(
            instrumentosSinTarifa,
          )}`,
        );
      }
      }

      // ==============================================================
      // 5. COTIZACIÓN
      // ==============================================================
      const sitiosCabecera: SitioCalibracion[] = [];
      if (getBoolean(datosExtraidos, 'calib_interno_usc', false)) sitiosCabecera.push('INTERNO_USC');
      if (getBoolean(datosExtraidos, 'calib_en_sitio', false)) sitiosCabecera.push('CLIENTE');
      if (getBoolean(datosExtraidos, 'calib_laboratorio_permanente', false)) sitiosCabecera.push('LABORATORIO');
      const normalizarSitio = (raw?: string | null): SitioCalibracion => {
        if (!raw) return 'LABORATORIO';
        const s = String(raw).trim().toUpperCase();
        if (s.includes('INTERNO USC') || s.includes('INTERNO_USC') || s === 'USC') return 'INTERNO_USC';
        if (
          s.startsWith('CLI') ||
          s.startsWith('SIT') ||
          s === 'EN SITIO' ||
          s.includes('CAMPO') ||
          s.includes('IN SITU') ||
          s.includes('CLIENTE')
        ) {
          return 'CLIENTE';
        }
        return 'LABORATORIO';
      };

      if (!idCotizacionFinal) {
        isCotizacionNueva = true;
        codigoCotizacionFinal = await generarConsecutivo(tx, 'COT');

        // ==========================================================
        // AGRUPAR INSTRUMENTOS PARA CALCULAR CANTIDAD (incluye sitio)
        // ==========================================================
        const itemsAgrupados = new Map<string, any>();

        for (const item of datosExtraidos.tablas) {
          if (!item.sitio?.trim() && sitiosCabecera.length > 1) {
            throw new Error(`Fila ${item.item ?? '?'} (${item.instrumento}): indica el sitio de calibración de este instrumento.`);
          }
          const sitio = item.sitio?.trim() ? normalizarSitio(item.sitio) : sitiosCabecera[0] ?? 'LABORATORIO';
          item.sitio = sitio;
          item.idUnidad = randomUUID();
          // Agrupa por tarifa resuelta (filas distintas de una familia = líneas distintas);
          // los instrumentos sin tarifa se agrupan por su propio nombre.
          const clave = JSON.stringify([item.tarifa_id ?? normalizar(item.instrumento).replace(/ /g, ''),
            normalizarServicioCotizado(item.tipo_servicio_real || item.tipo_servicio || 'NO ACREDITADO'), sitio]);

          const existente = itemsAgrupados.get(clave);

          if (existente) {
            existente.cantidad += 1;
            existente.idsUnidades.push(item.idUnidad);
          } else {
            itemsAgrupados.set(clave, {
              instrumento: item.instrumento_tarifa ?? item.instrumento,
              tipo_servicio: item.tipo_servicio_real || item.tipo_servicio || 'NO ACREDITADO',
              magnitud: item.magnitud_real || 'N/A',
              norma_tecnica: item.norma_tarifa ?? null,
              sitio,
              cantidad: 1,
              idsUnidades: [item.idUnidad],
              valor_unitario: decimalOrZero(item.valor_estimado), // Usa el PRECIO_U obtenido
            });
          }
        }

        // ==========================================================
        // CALCULAR VALOR TOTAL DE CADA ÍTEM Y SUBTOTAL
        // ==========================================================
        let subtotalGeneral = 0;

        const detallesCotizacion = Array.from(itemsAgrupados.values()).map(
          (item) => {
            const valorUnitario = item.valor_unitario;
            const cantidad = item.cantidad;

            // Multiplicación con operadores nativos
            const valorTotal = valorUnitario * cantidad;
            subtotalGeneral += valorTotal; // Acumulamos al gran total

            return {
              EQUIPO_DESCRIPCION: item.instrumento,
              TIPO_SERVICIO: item.tipo_servicio,
              MAGNITUD: item.magnitud,
              NORMA_TECNICA: item.norma_tecnica,
              CANTIDAD: cantidad,
              ID_UNIDADES: item.idsUnidades,
              VALOR_UNITARIO: valorUnitario,
              VALOR_TOTAL: valorTotal,
              sitio: item.sitio,
            };
          },
        );

        // ==========================================================
        // CREAR COTIZACIÓN (estado BORRADOR en importación directa)
        // ==========================================================
        const nuevaCotizacion = await tx.cotizaciones.create({
          data: {
            CODIGO_COTIZACION: codigoCotizacionFinal,
            ID_CLIENTE_FK: cliente.ID_CLIENTE,
            MONTO_TOTAL: subtotalGeneral, // Insertamos la suma total calculada
            ESTADO: 'BORRADOR',
            enviar: false,
            viaticos: 0,
            descuento: 0,
            cotizacion_detalles: {
              create: detallesCotizacion,
            },
          },
        });

        idCotizacionFinal = nuevaCotizacion.ID_COTIZACION;
        await tx.historial_estado_cotizacion.create({ data: {
          ID_COTIZACION_FK: idCotizacionFinal,
          ESTADO_NUEVO: 'BORRADOR',
          ID_USUARIO_FK: idUsuario,
          MOTIVO: 'Creada al importar una orden de trabajo.',
        } });
      } else {
        // ==============================================================
        // FLUJO 2: importación ligada a una cotización existente.
        // Reglas de negocio (bloquean antes de insertar):
        //   1. El NIT del archivo debe coincidir con el cliente de la cotización.
        //   2. Los instrumentos deben coincidir en cantidad exacta con los
        //      detalles de la cotización.
        // Esto también evita importar una OT Master "diferente" a una cotización
        // que ya tiene OTs: cualquier contenido distinto falla aquí.
        // ==============================================================
        const cotizacionExistente = await tx.cotizaciones.findUnique({
          where: { ID_COTIZACION: idCotizacionFinal },
          include: {
            clientes: true,
            cotizacion_detalles: { where: { activacion: true } },
          },
        });

        if (!cotizacionExistente) {
          throw new Error(`La cotización '${idCotizacionFinal}' no existe.`);
        }
        await validarClienteActivoParaOperacion(tx, cotizacionExistente.ID_CLIENTE_FK);

        if (!cotizacionAdmiteImportacionVinculada(cotizacionExistente.ESTADO)) {
          throw new UnrecoverableError(
            `La importación vinculada requiere una cotización APROBADA. La cotización ${cotizacionExistente.CODIGO_COTIZACION} está en estado ${cotizacionExistente.ESTADO}.`,
          );
        }

        // 1. NIT del cliente.
        const nitCotizacion = (cotizacionExistente.clientes?.NIT || '').trim().toLowerCase();
        if (nitCotizacion && nitCotizacion !== nitLimpio.trim().toLowerCase()) {
          throw new Error(
            `Validación fallida: el NIT del archivo ('${nitLimpio}') no coincide con el cliente de la cotización '${cotizacionExistente.CODIGO_COTIZACION}' ('${cotizacionExistente.clientes?.NIT}').`,
          );
        }

        // 2. Resolver cada instrumento del Excel contra las líneas de la
        //    cotización por coincidencia de nombre y control de cupos (quota-aware matching).
        const lineasCotizacion = cotizacionExistente.cotizacion_detalles;

        interface LineaControl {
          idDetalle: number;
          linea: (typeof lineasCotizacion)[number];
          esperado: number;
          asignados: number;
        }

        const lineasControl = new Map<number, LineaControl>();
        for (const d of lineasCotizacion) {
          lineasControl.set(d.ID_DETALLE, {
            idDetalle: d.ID_DETALLE,
            linea: d,
            esperado: d.CANTIDAD || 0,
            asignados: 0,
          });
        }

        const lineasPorNombre = new Map<string, LineaControl[]>();
        for (const d of lineasCotizacion) {
          const nombre = normalizar(d.EQUIPO_DESCRIPCION);
          const lista = lineasPorNombre.get(nombre) ?? [];
          const control = lineasControl.get(d.ID_DETALLE);
          if (control) lista.push(control);
          lineasPorNombre.set(nombre, lista);
        }

        for (const item of datosExtraidos.tablas) {
          const nombre = normalizar(item.instrumento);

          const candidatos = lineasPorNombre.get(nombre) ?? buscarNombresImportados(nombre, [...lineasPorNombre.keys()],
            (nombreCotizado) => nombreCotizado).flatMap((nombreCotizado) => lineasPorNombre.get(nombreCotizado) ?? []);
          if (!candidatos || candidatos.length === 0) {
            throw new Error(
              `Validación fallida: el instrumento '${item.instrumento}' no existe en la cotización '${cotizacionExistente.CODIGO_COTIZACION}'.`,
            );
          }

          const sitioExcel = item.sitio ? normalizarSitio(item.sitio) : null;
          const tipoExcel = item.tipo_servicio?.trim() ? normalizarServicioImportado(item.tipo_servicio) : '';

          const compatibles = candidatos.filter((c) =>
            c.asignados < c.esperado &&
            (!sitioExcel || normalizarSitio(c.linea.sitio) === sitioExcel) &&
            (!tipoExcel || normalizarServicioImportado(c.linea.TIPO_SERVICIO) === tipoExcel));
          if (compatibles.length !== 1) {
            throw new Error(`Fila ${item.item ?? '?'} (${item.instrumento}): indica un sitio y servicio que coincidan con una sola línea de la cotización.`);
          }
          const [seleccionado] = compatibles;

          item.idUnidad = seleccionado.linea.ID_UNIDADES?.[seleccionado.asignados] ?? null;
          seleccionado.asignados += 1;
          const linea = seleccionado.linea;

          // Nombre, tipo, magnitud y precio desde la línea de cotización resuelta
          item.instrumento = linea.EQUIPO_DESCRIPCION;
          item.instrumento_tarifa = linea.EQUIPO_DESCRIPCION;
          item.tipo_servicio = linea.TIPO_SERVICIO;
          item.tipo_servicio_real = linea.TIPO_SERVICIO;
          item.magnitud_real = linea.MAGNITUD;
          item.valor_estimado = Number(linea.VALOR_UNITARIO);
          item.sitio = normalizarSitio(linea.sitio);
        }

        // 3. Cantidad exacta: lo importado debe igualar la CANTIDAD de cada línea.
        const discrepancias: {
          instrumento: string;
          sitio: string;
          tipoServicio: string;
          esperado: number;
          encontrado: number;
        }[] = [];

        for (const control of lineasControl.values()) {
          if (control.esperado !== control.asignados) {
            discrepancias.push({
              instrumento: control.linea.EQUIPO_DESCRIPCION,
              sitio: normalizarSitio(control.linea.sitio),
              tipoServicio: control.linea.TIPO_SERVICIO,
              esperado: control.esperado,
              encontrado: control.asignados,
            });
          }
        }

        if (discrepancias.length > 0) {
          const detalle = `las cantidades del archivo no coinciden con la cotización '${cotizacionExistente.CODIGO_COTIZACION}'. Detalle: ${JSON.stringify(discrepancias)}`;
          if (BLOQUEAR_DISCREPANCIA_COTIZACION) {
            throw new Error(`Validación fallida: ${detalle}`);
          }
          advertencias.push(`Aviso: ${detalle}`);
        }

        codigoCotizacionFinal = cotizacionExistente.CODIGO_COTIZACION;
      }
      // ==============================================================
      // 6. DATOS DE CABECERA DE LA OT (se aplican a cada OT generada)
      // ==============================================================
      const datosOT = {
        // Área certificado / cliente (desde el Excel, con fallback al cliente).
        Razon_social: getString(datosExtraidos, 'cert_razon_social') || cliente.RAZON_SOCIAL,
        NIT: getString(datosExtraidos, 'cert_nit') || cliente.NIT,
        dirrecion: getString(datosExtraidos, 'cert_direccion') || cliente.dirrecion,
        ciudad: getString(datosExtraidos, 'cert_ciudad') || cliente.ciudad,
        CORREO_CERTIFICADO: getString(datosExtraidos, 'cert_email_certificados') || cliente.CORREO,
        CORREO_FACTURA: getString(datosExtraidos, 'cert_email_factura') || cliente.CORREO,
        FECHA_LIMITE_FACTURACION: getDate(
          datosExtraidos,
          'cert_fecha_limite_facturacion',
        ),

        // Área calibración
        ES_INTERNO_USC: getBoolean(datosExtraidos, 'calib_interno_usc', false),
        PERSONA_CONTACTO: getString(datosExtraidos, 'calib_persona_contacto'),
        TELEFONO_CONTACTO: getString(datosExtraidos, 'calib_telefono'),
        FECHA_CALIBRACION: fechaCalibracion,
        HORA_CALIBRACION: horaCalibracion,

        // Área solicitante
        razon_social_solicitante: getString(
          datosExtraidos,
          'solicitante_razon_social',
        ),
        NIT_solicitante: getString(datosExtraidos, 'solicitante_nit'),
        dirrecion_solcitante: getString(
          datosExtraidos,
          'solicitante_direccion',
        ),
        ciudad_solcitante: getString(datosExtraidos, 'solicitante_ciudad'),
        PERSONA_CONTACT_SOLCITANTE: getString(
          datosExtraidos,
          'solicitante_contacto',
        ),
        TELEFONO_CONTACTO_SOLICITANTE: getString(
          datosExtraidos,
          'solicitante_telefono',
        ) || cliente.TELEFONO,
        no_orden_trabajo: getString(datosExtraidos, 'no_orden_trabajo'),
        no_cotizacion: codigoCotizacionFinal,
        RESPONSABLE: getString(datosExtraidos, 'responsable'),
        FECHA_CALIBRACION_DILIGENCIAMENTO: getDate(
          datosExtraidos,
          'fecha_diligenciamiento',
        ),
        REQUIERE_ANEXO: getBoolean(
          datosExtraidos,
          'requiere_anexo_instrumentos',
          false,
        ),

        OBSERVACIONES: getString(datosExtraidos, 'observaciones'),
      };

      // ==============================================================
      // 6. RESOLVER SITIO POR FILA + SPLIT ENGINE
      // ==============================================================
      const detallesCotizacion = await tx.cotizacion_detalles.findMany({
        where: {
          ID_COTIZACION_FK: idCotizacionFinal,
          activacion: true,
        },
      });

      const sitioPorClave = new Map<string, SitioCalibracion>();
      for (const d of detallesCotizacion) {
        const inst = familiaDe(d.EQUIPO_DESCRIPCION);
        const tipo = normalizar(d.TIPO_SERVICIO);
        const sitio = normalizarSitio(d.sitio);
        if (tipo && !sitioPorClave.has(`${inst}|${tipo}`)) {
          sitioPorClave.set(`${inst}|${tipo}`, sitio);
        }
        if (!sitioPorClave.has(inst)) {
          sitioPorClave.set(inst, sitio);
        }
      }

      const resolverSitio = (item: ExtractedInstrument): SitioCalibracion => {
        if (item.sitio) return normalizarSitio(item.sitio);
        const inst = familiaDe(item.instrumento_tarifa ?? item.instrumento);
        const tipo = normalizar(item.tipo_servicio_real || item.tipo_servicio || '');
        if (tipo) {
          const s = sitioPorClave.get(`${inst}|${tipo}`);
          if (s) return s;
        }
        return sitioPorClave.get(inst) ?? 'LABORATORIO';
      };

      const instrumentosResueltos: InstrumentoResuelto[] = datosExtraidos.tablas.map((item) => ({
        idUnidad: item.idUnidad,
        item: item.item != null ? Number(item.item) : null,
        tipo_servicio: item.tipo_servicio_real || item.tipo_servicio || 'Calibración',
        instrumento: item.instrumento,
        fabricante: item.fabricante,
        modelo: item.modelo,
        serie: item.serie,
        codigo_interno: item.codigo_interno,
        ubicacion: item.ubicacion,
        puntos_calibracion: item.puntos_calibracion,
        unidad: item.unidad,
        intervalo_medicion: item.intervalo_medicion,
        resolucion_division: item.resolucion_division,
        declaracion_conformidad: item.declaracion_conformidad,
        emp_ajuste_control: item.emp_ajuste_control,
        emp_limite_control: item.emp_limite_control,
        documento_especificacion: item.documento_especificacion,
        regla_decision: item.regla_decision,
        asignado: idUsuario,
        sitio: resolverSitio(item),
      }));

      const esHeterogenea = new Set(instrumentosResueltos.map((i) => i.sitio)).size > 1;

      // Flujo 2 heterogéneo: localizar la OT Master (SITIO_CALIBRACION = null).
      let idOtMaster: number | null = null;
      let codigoOtMaster: string | null = null;
      if (id_cotizacion != null && esHeterogenea) {
        const master = await tx.ordenes_trabajo.findFirst({
          where: { ID_COTIZACION_FK: idCotizacionFinal, SITIO_CALIBRACION: null, VIGENTE: true },
        });
        if (master) {
          idOtMaster = master.ID_ORDEN_TRABAJO;
          codigoOtMaster = master.CODIGO_OT;
        }
      }

      const solicitante =
        getString(datosExtraidos, 'solicitante_razon_social') || cliente.RAZON_SOCIAL;

      let resultado: { ots: { id: number; codigo: string; esNueva: boolean }[]; recepciones: { id: number; codigo: string; esNueva: boolean }[] };
      let sinCambiosLocal = false;

      // ¿Existe ya una familia vigente de OTs para esta cotización?
      const familiaExistente = id_cotizacion != null
        ? await tx.ordenes_trabajo.findFirst({
            where: { ID_COTIZACION_FK: idCotizacionFinal, VIGENTE: true },
          })
        : null;

      esReimportacion = familiaExistente != null;

      if (id_cotizacion != null && familiaExistente) {
        // ==============================================================
        // RE-IMPORTACIÓN (Flujo 2): diff + versionado si hay cambios.
        // La cotización permanece intacta. Si no hay cambios, no se toca nada.
        // ==============================================================
        const versionado = await reimportarFamiliaOTVersionada(tx, {
          idCotizacion: idCotizacionFinal,
          idCliente: cliente.ID_CLIENTE,
          idUsuario,
          datosOT,
          instrumentosResueltos,
          solicitante,
        });

        if (!versionado.cambio) {
          sinCambiosLocal = true;
          resultado = { ots: [], recepciones: [] };
        } else {
          resultado = { ots: versionado.ots, recepciones: versionado.recepciones };
        }
      } else {
        // ==============================================================
        // IMPORTACIÓN INICIAL (Flujo 1, o Flujo 2 sin OT aún):
        // split por sitio (crea familia nueva).
        // ==============================================================
        const split = await splitHeterogeneousOT(tx, instrumentosResueltos, {
          idCotizacion: idCotizacionFinal,
          idCliente: cliente.ID_CLIENTE,
          idUsuario,
          idOtMaster,
          datosOT,
          solicitante,
        });
        resultado = { ots: split.ots, recepciones: split.recepciones };
        if (idOtMaster != null && await sincronizarOTMaestraDesdeRecepcion(tx, idOtMaster)) {
          const maestra = await tx.ordenes_trabajo.findUniqueOrThrow({
            where: { ID_ORDEN_TRABAJO: idOtMaster },
            select: { CODIGO_OT: true },
          });
          resultado.ots.push({ id: idOtMaster, codigo: maestra.CODIGO_OT, esNueva: false });
        }
      }

      sinCambios = sinCambiosLocal;

      for (const o of resultado.ots) {
        otsProcesadas.push({ id: o.id, codigo: o.codigo, esNueva: o.esNueva });
      }
      for (const r of resultado.recepciones) {
        recepcionesProcesadas.push({ id: r.id, codigo: r.codigo, esNueva: r.esNueva });
      }

      // ==============================================================
      // 7. HISTORIAL DE CAMBIOS (solo en re-importación con cambios)
      // ==============================================================
      if (esReimportacion && !sinCambios) {
        const ultimaVersion = await tx.historial_cambios.findFirst({
          where: { id_cotizacion: idCotizacionFinal },
          orderBy: { created_at: 'desc' },
        });

        let siguienteNum = 1;
        if (ultimaVersion && ultimaVersion.numero_version) {
          const match = ultimaVersion.numero_version.match(/V(\d+)/);
          if (match) siguienteNum = parseInt(match[1], 10) + 1;
        }

        await tx.historial_cambios.create({
          data: {
            id: crypto.randomUUID(),
            numero_version: `V${siguienteNum}`,
            fecha_cambio: new Date(),
            descripcion:
              'Re-importación de Orden de Trabajo con detección de cambios (nueva versión de la OT).',
            observaciones: null,
            aprobo: 'Sistema',
            id_cotizacion: idCotizacionFinal,
            updated_at: new Date(),
          },
        });
      }

      // Para el documento definitivo: en re-importación se ancla a la nueva OT
      // (Master o primera OT creada); en importación inicial, a la Master existente
      // o a la primera OT operativa.
      if (esReimportacion) {
        if (resultado.ots[0]) {
          idOtFinal = resultado.ots[0].id;
          codigoOTFinal = resultado.ots[0].codigo;
        } else if (resultado.recepciones[0]) {
          const recepcion = await tx.recepciones_equipo.findUniqueOrThrow({
            where: { ID_RECEPCION: resultado.recepciones[0].id }, include: { ordenes_trabajo: true },
          });
          if (recepcion.ordenes_trabajo) {
            idOtFinal = recepcion.ordenes_trabajo.ID_ORDEN_TRABAJO;
            codigoOTFinal = recepcion.ordenes_trabajo.CODIGO_OT;
          }
        }
      } else if (idOtMaster != null && codigoOtMaster) {
        idOtFinal = idOtMaster;
        codigoOTFinal = codigoOtMaster;
      } else if (resultado.ots[0]) {
        idOtFinal = resultado.ots[0].id;
        codigoOTFinal = resultado.ots[0].codigo;
      } else if (resultado.recepciones[0]) {
        const recepcion = await tx.recepciones_equipo.findUniqueOrThrow({
          where: { ID_RECEPCION: resultado.recepciones[0].id }, include: { ordenes_trabajo: true },
        });
        if (!recepcion.ordenes_trabajo) throw new Error('La recepción importada no tiene OT vinculada.');
        idOtFinal = recepcion.ordenes_trabajo.ID_ORDEN_TRABAJO;
        codigoOTFinal = recepcion.ordenes_trabajo.CODIGO_OT;
      }
      if (!sinCambios) {
        if (!idOtFinal) throw new Error('La importación no tiene una OT vinculada para archivar su archivo.');
        const documentos: Omit<SolicitudGeneracion, 'tipo_entry'>[] = [
          ...(isCotizacionNueva ? [{ tipo: 1, id_registro: idCotizacionFinal, action: 'cot_create' as const }] : []),
          ...otsProcesadas.map((orden) => ({
            tipo: 2,
            id_registro: orden.id,
            action: (esHeterogenea ? orden.id === idOtMaster : orden.id === otsProcesadas[0]?.id)
              ? 'ot_update' as const
              : undefined,
          })),
          ...recepcionesProcesadas.map((recepcion) => ({
            tipo: 3, id_registro: recepcion.id, action: recepcion.esNueva ? 'rec_create' as const : 'rec_update' as const,
          })),
        ];
        for (const documento of documentos) {
          await registrarGeneracionPendiente(tx, 'procesar_excel_importado', { ...documento, tipo_entry: 'prod', id_usuario: idUsuario });
        }
        const publicacion = { idOtFinal, codigoOTFinal, tablasImportadas: datosExtraidos.tablas.length, advertencias };
        await tx.quote.update({ where: { id: id_job }, data: { data: { publicacion } } });
        await registrarBitacora(tx, {
          action: 'IMPORT_OT',
          tableName: 'ordenes_trabajo',
          recordId: idOtFinal,
          userId: idUsuario,
          ip: payload.clientIp,
          details: {
            importJobId: id_job,
            quoteId: idCotizacionFinal,
            orderCode: codigoOTFinal,
            orderIds: resultado.ots.map((orden) => orden.id),
            receptionIds: resultado.recepciones.map((recepcion) => recepcion.id),
            instruments: datosExtraidos.tablas.length,
            reimport: esReimportacion,
            warnings: advertencias.length,
          },
        });
      }
    });

    // ================================================================
    // Si no hubo cambios en la re-importación, no se regeneran documentos.
    // ================================================================
    if (sinCambios) {
      await prisma.quote.update({
        where: { id: id_job },
        data: {
          status: 'COMPLETED',
          data: { sinCambios: true, advertencias },
        },
      });
      await eliminarTemporalImportacion(s3KeyTemp);
      return {
        success: true,
        sinCambios: true,
        idUsuario,
        advertencias,
        triggers: [],
      };
    }

    return await publicarImportacion(payload, {
      idOtFinal, codigoOTFinal, tablasImportadas: datosExtraidos.tablas.length, advertencias,
    });
  } catch (error) {
    console.error('Error importando OTE:', error);

    // NO se elimina el archivo temporal: se conserva para permitir reintentos
    // manuales/automáticos del mismo job sin re-subir el Excel.
    console.warn(`[import-worker] Archivo temporal conservado para reintento: ${s3KeyTemp}`);

    throw error;
  } finally {
    await fs.promises.rm(rutaArchivoLocal, { force: true }).catch(() => {});
  }
}

// ============================================================================
// WORKER BULLMQ
// ============================================================================

export const worker_import = new Worker<ImportarOTEPayload>(
  IMPORTAR_QUEUE,
  async (job: Job<ImportarOTEPayload>) => {
    return await importarOrdenTrabajoExcel(job.data);
  },
  {
    connection: getRedisConnection(),
    concurrency: 2,
  },
);

worker_import.on('completed', (job) => {
  console.log(`[import-worker] Job ${job.id} completado con éxito.`);
});

worker_import.on('failed', async (job, err) => {
  console.error(
    `❌ [import-worker] Job ${job?.id} falló: ${err.message}`,
  );
  if (!job) return;
  try {
    if (await job.getState() !== 'failed') return;
    const id = job.data.id_job;
    const seguimiento = await prisma.quote.findUnique({ where: { id }, select: { data: true } });
    if (!seguimiento) return;
    await prisma.quote.updateMany({
      where: { id, status: { not: 'COMPLETED' } },
      data: { status: 'FAILED', data: { ...(seguimiento.data as object), error: err.message } },
    });
  } catch (error) {
    console.error('[import-worker] No se pudo registrar el fallo definitivo de la importación:', error);
  }
});

worker_import.on('error', (err) => {
  console.error('🚨 [import-worker] Error crítico en Redis:', err);
});
