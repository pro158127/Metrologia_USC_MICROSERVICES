// ============================================================
// recepciones.tsx - Componente principal de Recepción de Equipos
// ============================================================
// FASE 1-5: Implementación completa con contexto reactivo,
// mapeo a Prisma, y mutaciones con placeholder para Excel.
// ============================================================

"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { FiltrosClienteCotizacion, useFiltrosClienteCotizacion } from "@/app/dashboard/components/FiltrosClienteCotizacion";
import { useModuleSplashReady } from "@/app/dashboard/components/PageLoadSplash";
import {
  Ban,
  Package,
  FileText,
  CheckCircle,
  ArrowLeft,
  Calendar,
  Filter,
  Plus,
  History,
  X,
} from "lucide-react";

// Importar el contexto y los tipos
import { useDbTable, useDbActions, useDbLoading } from "./../../componets/tables_recharge";
import { useSession } from "next-auth/react";
import { usePermissions } from "@/app/lib/permissions/usePermissions";
import { usePlantillasOperativas } from "@/app/lib/usePlantillasOperativas";
import { PlantillasIncompletasBanner } from "@/app/dashboard/components/PlantillasIncompletasBanner";
import type {
  FilaInstrumento,
  FormularioRecepcion,
  RecepcionConInfo,
  FilterBarProps,
  RecepcionCardProps,
  DatosGeneralesSectionProps,
  SolicitanteRecepcion,
  TablaInstrumentosProps,
  InspeccionYFirmasSectionProps,
  FormFooterActionsProps,
  RecepcionEquipoModel,
} from "@/tipos/recepciones";

// ============================================================
// 2. FUNCIÓN PARA CREAR FILA VACÍA
// ============================================================

const generarIdUnico = () => Math.random().toString(36).substring(2, 9);
const crearFilaInstrumentoVacia = (): FilaInstrumento => ({
  id: generarIdUnico(),
  instrumento: "",
  tipoServicio: "",
  marca: "",
  modelo: "",
  serie: "",
  codigoInterno: "",
  resolucion: "",
  // 🟢 Separamos IBC en Entrada (_in) y Salida (_out) con estado inicial null (gris)
  ibcE_in: null, ibcT_in: null, ibcD_in: null, ibcA_in: null,
  ibcE_out: null, ibcT_out: null, ibcD_out: null, ibcA_out: null,
  sensorInt: false,
  sensorExt: false,
  estampilla: "",
  observaciones: "",
  verificadoExcel: true,
  observacionesSecretaria: "",
  idTarifaSeleccionada: undefined,
});

// ============================================================
// 3. COMPONENTES HIJOS (adaptados a los nuevos contratos)
// ============================================================

// 3.1 Toast
const ToastNotification = ({ message }: { message: string }) => {
  if (!message) return null;
  return (
    <div className="fixed top-4 right-4 z-50 px-4 py-3 rounded-xl bg-slate-900 text-white text-xs font-bold shadow-lg border border-slate-800">
      {message}
    </div>
  );
};

// 3.2 Header
const HeaderSection = ({
  selectedRecepcionId,
  onBack,
}: {
  selectedRecepcionId: string | null;
  onBack: () => void;
}) => {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 mb-6 border-b border-slate-100 pb-4">
      <div className="flex items-center gap-3">
        {selectedRecepcionId ? (
          <button
            onClick={onBack}
            className="p-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition cursor-pointer"
          >
            <ArrowLeft size={16} />
          </button>
        ) : (
          <Package size={20} color="#5680F9" />
        )}
        <h1 className="text-xl font-bold text-slate-800 border-l-[3.5px] border-[#5680F9] pl-3">
          {selectedRecepcionId
            ? `Formato R-CM010: ${selectedRecepcionId}`
            : "Recepciones de Equipos"}
        </h1>
      </div>
    </div>
  );
};

function referenciaComercialRecepcion({ raw, solicitante, codigoCotizacion }: RecepcionConInfo) {
  return {
    idCliente: raw.cotizacion?.idCliente ?? raw.ordenTrabajo?.idCliente,
    nombreCliente: raw.cotizacion?.cliente?.razonSocial ?? raw.ordenTrabajo?.cliente?.razonSocial ?? solicitante,
    idCotizacion: raw.idCotizacion ?? raw.ordenTrabajo?.idCotizacion,
    codigoCotizacion: codigoCotizacion || raw.ordenTrabajo?.cotizacion?.codigo,
  };
}

// 3.3 FilterBar
const FilterBar = ({
  filtrosComerciales,
  filtroAnio,
  filtroMes,
  filtroDia,
  aniosDisponibles,
  onAnioChange,
  onMesChange,
  onDiaChange,
  onAgregarRecepcion,
}: FilterBarProps & { filtrosComerciales: React.ComponentProps<typeof FiltrosClienteCotizacion> }) => {
  const { can } = usePermissions();
  const puedeRegistrar = can("recepcion_de_equipos", "registrar");
  const MESES = [
    { value: "all", label: "Todos los meses" },
    { value: "01", label: "Enero" },
    { value: "02", label: "Febrero" },
    { value: "03", label: "Marzo" },
    { value: "04", label: "Abril" },
    { value: "05", label: "Mayo" },
    { value: "06", label: "Junio" },
    { value: "07", label: "Julio" },
    { value: "08", label: "Agosto" },
    { value: "09", label: "Septiembre" },
    { value: "10", label: "Octubre" },
    { value: "11", label: "Noviembre" },
    { value: "12", label: "Diciembre" },
  ];

  return (
    <div className="bg-white border border-slate-200 p-4 rounded-2xl shadow-sm flex flex-wrap items-center justify-between gap-4">
      <div className="flex flex-wrap items-center gap-4 w-full md:w-auto">
        <div className="flex items-center gap-1.5 text-slate-500 text-xs font-bold mr-2">
          <Filter size={14} className="text-[#5680F9]" />
          <span>Filtrar por:</span>
        </div>

        <FiltrosClienteCotizacion {...filtrosComerciales} />

        <select
          value={filtroAnio}
          onChange={(e) => onAnioChange(e.target.value)}
          className="bg-slate-50 border border-slate-200 text-xs rounded-xl px-3 py-1.5 outline-none font-medium text-slate-700"
        >
          <option value="all">Todos los años</option>
          {aniosDisponibles.map((anio) => (
            <option key={anio} value={anio}>
              {anio}
            </option>
          ))}
        </select>
        <select
          value={filtroMes}
          onChange={(e) => onMesChange(e.target.value)}
          className="bg-slate-50 border border-slate-200 text-xs rounded-xl px-3 py-1.5 outline-none font-medium text-slate-700"
        >
          {MESES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
        <div className="h-6 w-[1px] bg-slate-200 hidden md:block" />
        <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1">
          <Calendar size={13} className="text-slate-400" />
          <input
            type="date"
            value={filtroDia}
            onChange={(e) => onDiaChange(e.target.value)}
            className="bg-transparent border-none text-xs outline-none text-slate-700 font-medium cursor-pointer"
          />
        </div>
      </div>

      {puedeRegistrar && (
      <button
        type="button"
        onClick={onAgregarRecepcion}
        className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#5680F9] text-white text-xs font-bold hover:bg-[#4069E2] cursor-pointer shadow-sm border-none"
      >
        <Plus size={14} /> Agregar Recepción
      </button>
      )}
    </div>
  );
};

// 3.4 Tarjeta de Recepción (antes OrdenTrabajoCard)
const RecepcionCard = ({ recepcionInfo, onSelect }: RecepcionCardProps) => {
  return (
    <div
      onClick={() => onSelect(recepcionInfo.raw)}
      className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-sm hover:border-[#5680F9]/40 transition-all cursor-pointer min-h-32 flex flex-col justify-between"
    >
      <div>
        <div className="flex items-center justify-between mb-1">
          <span className="text-sm font-extrabold text-slate-800 group-hover:text-[#5680F9]">
            {recepcionInfo.codigo}
          </span>
          <span className="text-[9px] font-extrabold px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 font-mono">
            {recepcionInfo.fecha}
          </span>
        </div>
        <div className="text-xs font-medium text-slate-600">
          {recepcionInfo.solicitante || "Solicitante no especificado"}
        </div>
        <div className="text-[10px] text-slate-400 font-medium mt-1">
          {recepcionInfo.codigoCotizacion && (
            <span className="mr-2">Cot: {recepcionInfo.codigoCotizacion}</span>
          )}
          {recepcionInfo.codigoOT && (
            <span>OT: {recepcionInfo.codigoOT}</span>
          )}
        </div>
      </div>
      <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider pt-2 border-t border-slate-100">
        📦 {recepcionInfo.cantidadInstrumentos} Equipos
      </div>
    </div>
  );
};

// 3.5 DatosGeneralesSection
const DatosGeneralesSection = ({
  // Valores del formulario
  solicitante,
  idCliente,
  nombreQuienEntrega,
  cotizacionCodigo,
  ordenTrabajoCodigo,
  sitioCalibracion,
  fechaRecepcion,
  fechaSalida,
  nombreQuienRecibe,
  nombreQuienEmpaca,
  // Datos para sugerencias (desde contexto)
  solicitantes,
  cargandoSolicitantes,
  onSeleccionarSolicitante,
  // Función de actualización
  isNew, // 🟢 Nueva propiedad
  bloqueado = false,
  nombreRecibeBloqueado = false,
  onUpdateGeneral,
}: DatosGeneralesSectionProps & {
  isNew: boolean;
  nombreRecibeBloqueado?: boolean;
}) => {
  // La cotización y la OT se vinculan desde su flujo propio, nunca manualmente aquí.
  const camposRaizBloqueados = true;
  const altaIndependiente = isNew && !cotizacionCodigo.trim() && !ordenTrabajoCodigo.trim();

  return (
    <div className="rounded-2xl border border-slate-100 bg-white shadow-sm p-5">
      <div className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-4 border-l-[3px] border-[#5680F9] pl-2.5">
        Datos Generales del Formato (Recepción)
      </div>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="md:col-span-2">
          <label htmlFor="solicitante-recepcion" className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">
            Solicitante
          </label>
          {altaIndependiente ? (
            <select
              id="solicitante-recepcion"
              value={idCliente ?? ""}
              onChange={(event) => onSeleccionarSolicitante(
                solicitantes.find((cliente) => cliente.idCliente === Number(event.target.value)),
              )}
              disabled={cargandoSolicitantes}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
            >
              <option value="">{cargandoSolicitantes ? "Cargando solicitantes…" : "Seleccione el solicitante registrado"}</option>
              {solicitantes.map((cliente) => (
                <option key={cliente.idCliente} value={cliente.idCliente}>
                  {cliente.razonSocial} · {cliente.nitCedula}
                </option>
              ))}
            </select>
          ) : (
            <input
              id="solicitante-recepcion"
              value={solicitante}
              readOnly
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-100 text-xs"
            />
          )}
        </div>
        <div>
          <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">
            Nombre quién entrega
          </label>
          <input
            value={nombreQuienEntrega}
            onChange={(e) => onUpdateGeneral("nombreQuienEntrega", e.target.value)}
            className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">
            Cotización (asignación automática)
          </label>
          <input
            value={cotizacionCodigo}
            placeholder={isNew ? "Se asigna automáticamente al guardar" : "Sin cotización asociada"}
            disabled={camposRaizBloqueados}
            className={`w-full px-3 py-1.5 rounded-xl border text-xs ${camposRaizBloqueados ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed font-medium' : 'bg-white border-slate-200'}`}
          />
        </div>

       <div className="md:col-span-2">
          <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">
            Orden de Trabajo (asignación automática)
          </label>
          <input
            value={ordenTrabajoCodigo}
            placeholder={isNew ? "Pendiente de aprobación" : "Sin OT asociada"}
            disabled={camposRaizBloqueados}
            className={`w-full px-3 py-1.5 rounded-xl border text-xs ${camposRaizBloqueados ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed font-medium' : 'bg-white border-slate-200'}`}
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">
            Sitio de la calibración
          </label>
          <div className="flex gap-4 items-center h-[34px]">
            <label className="inline-flex items-center text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="radio"
                name="sitioGlobal"
                disabled={bloqueado}
                value="Laboratorio permanente"
                checked={sitioCalibracion === "Laboratorio permanente"}
                onChange={(e) => onUpdateGeneral("sitioCalibracion", e.target.value)}
                className="mr-1.5"
              />{" "}
              Laboratorio permanente
            </label>
            <label className="inline-flex items-center text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="radio"
                name="sitioGlobal"
                disabled={bloqueado}
                value="Instalaciones del cliente"
                checked={sitioCalibracion === "Instalaciones del cliente"}
                onChange={(e) => onUpdateGeneral("sitioCalibracion", e.target.value)}
                className="mr-1.5"
              />{" "}
              Instalaciones del cliente
            </label>
            <label className="inline-flex items-center text-xs font-medium text-slate-700">
              <input
                type="radio"
                name="sitioGlobal"
                value="Interno USC"
                checked={sitioCalibracion === "Interno USC"}
                disabled={bloqueado}
                onChange={(e) => onUpdateGeneral("sitioCalibracion", e.target.value)}
                className="mr-1.5"
              />
              Interno USC
            </label>
          </div>
        </div>
        <div>
          <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">
            Fecha de recepción
          </label>
          <input
            type="date"
            value={fechaRecepcion}
            onChange={(e) => onUpdateGeneral("fechaRecepcion", e.target.value)}
            className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">
            Fecha de salida
          </label>
          <input
            type="date"
            value={fechaSalida}
            onChange={(e) => onUpdateGeneral("fechaSalida", e.target.value)}
            className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
          />
        </div>

        <div className="md:col-span-2">
          <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">
            Nombre quién recibe
          </label>
          <input
            value={nombreQuienRecibe}
            disabled={nombreRecibeBloqueado}
            onChange={(e) => onUpdateGeneral("nombreQuienRecibe", e.target.value)}
            className={`w-full px-3 py-1.5 rounded-xl border text-xs ${
              nombreRecibeBloqueado
                ? "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed font-medium"
                : "bg-white border-slate-200"
            }`}
          />
        </div>
          <p className="col-span-full -mt-3 text-[10px] text-slate-500">
            Se registra la cuenta que guarda la primera recepción con instrumentos.
          </p>
        <div className="md:col-span-2">
          <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">
            Nombre quién empaca
          </label>
          <input
            value={nombreQuienEmpaca}
            onChange={(e) => onUpdateGeneral("nombreQuienEmpaca", e.target.value)}
            className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
          />
        </div>
      </div>
    </div>
  );
};

// 3.6 TablaInstrumentos con selector desde tarifas
const claveServicioRecepcion = (servicio: string) => servicio.trim().toLowerCase().replace(/[_\s]+/g, " ");

const etiquetaServicioRecepcion = (servicio: string) => {
  const clave = claveServicioRecepcion(servicio);
  if (clave === "acreditado") return "Acreditado";
  if (clave === "no acreditado") return "No acreditado";
  return servicio.trim();
};

const tiposServicioRecepcion = (servicios: string[]) =>
  [...new Map(servicios.filter((servicio) => servicio.trim()).map((servicio) =>
    [claveServicioRecepcion(servicio), etiquetaServicioRecepcion(servicio)] as const))];

// Los campos de texto con datalist eliminan saltos de línea de las opciones.
const textoUnaLineaRecepcion = (texto: string) => texto.trim().replace(/\s+/g, " ");

const opcionTarifaRecepcion = (tarifa: { Instrumento: string; tipoServicio: string; magnitud: string; Norma: string }) =>
  textoUnaLineaRecepcion(`${tarifa.Instrumento} — ${etiquetaServicioRecepcion(tarifa.tipoServicio)} · ${tarifa.magnitud} · ${tarifa.Norma}`);

const claveInstrumentoRecepcion = (nombre: string) => textoUnaLineaRecepcion(nombre).toLocaleLowerCase("es-CO");

const TablaInstrumentos = ({
  instrumentos,
  tarifasDisponibles,
  tecnicosInstrumentos,
  onFilaChange,
  onAgregarFila,
  onEliminarFila,
  onReactivarFila,
}: TablaInstrumentosProps) => {
  const { can } = usePermissions();
  const puedeRegistrar = can("recepcion_de_equipos", "registrar");
  const tarifasActivas = useMemo(
    () => tarifasDisponibles.filter((tarifa) => tarifa.estado === "ACTIVO"),
    [tarifasDisponibles],
  );

  return (
    <div className="rounded-2xl border border-slate-100 bg-white shadow-sm overflow-hidden">
      <div className="p-4 bg-slate-50/50 border-b border-slate-100 flex items-center justify-between">
        <div>
          <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
            Estructura de Equipos Metrológicos
          </span>
          <p className="mt-1 text-[10px] text-slate-600">
            Para asignar: fecha de recepción, IBC de entrada completo y estampilla válida en al menos un instrumento. Si una condición IBC queda roja, describe el hallazgo. La OT pasa a calibración cuando todas las unidades activas estén vinculadas, completas y calibradas.
          </p>
        </div>
        {puedeRegistrar && (
        <button
          type="button"
          onClick={onAgregarFila}
          className="flex items-center gap-1 px-3 py-1 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 border-none cursor-pointer"
        >
          <Plus size={12} /> Añadir Instrumento
        </button>
        )}
      </div>

      <div className="overflow-auto max-h-[400px] w-full">
        <table className="w-full text-left border-collapse min-w-[1550px]">
          <thead>
            <tr className="bg-slate-900 text-[10px] font-bold uppercase tracking-wider text-white border-b border-slate-800 sticky top-0 z-10">
          
          <th className="p-3 w-48">Instrumento</th>
          <th className="p-3 w-48">Tipo de servicio</th>
          <th className="p-3 w-52">Técnico asignado</th>
              <th className="p-3 w-32">Marca</th>
              <th className="p-3 w-32">Modelo</th>
              <th className="p-3 w-32">Serie</th>
              <th className="p-3 w-40">Código Interno / Inventario</th>
              <th className="p-3 w-28 text-center">Resolución</th>
              <th className="p-3 text-center w-28">
                Tipo sensor temp <br />
                <span className="text-[9px] font-normal text-slate-300">(Int | Ext)</span>
              </th>
              <th className="p-3 text-center w-40">
                Estado del IBC <br />
                <span className="text-[9px] font-normal text-slate-300">(E · T · D · A)</span>
              </th>
              <th className="p-3 w-28">Estampilla</th>
              <th className="p-3">Descripción del hallazgo / observaciones</th>
              <th className="p-3 text-center w-12">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {instrumentos.map((inst, i) => (
              <tr
                key={inst.id}
                className={`hover:bg-slate-50/50 transition-colors ${inst.estadoCalibracion === "NO_CALIBRABLE" ? "bg-amber-50/70" : ""} ${
                  !inst.verificadoExcel ? "bg-red-50/20" : ""
                }`}
              >
             

                <td className="p-3 font-bold text-slate-700">
                  <div className="relative">
                    {inst.estadoCalibracion === "NO_CALIBRABLE" && <span className="mb-1 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-bold uppercase text-amber-800">No calibrable</span>}
                    <input
                      list={`instrumentos-${i}`}
                      value={inst.instrumento.replace(/[\r\n]+/g, " ")}
                      disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || inst.calibracionIniciada || inst.certificadoAprobado}
                      onChange={(e) => onFilaChange(i, "instrumento", e.target.value)}
                      placeholder="Escriba o seleccione"
                      className="w-full p-1 border border-slate-200 rounded font-medium"
                    />
                    <datalist id={`instrumentos-${i}`}>
                      {tarifasActivas.map((tarifa) => (
                        <option key={tarifa.idTarifa} value={opcionTarifaRecepcion(tarifa)} />
                      ))}
                    </datalist>
                  </div>
                  {!inst.verificadoExcel && (
                    <div className="mt-1.5">
                      <textarea
                        value={inst.observacionesSecretaria}
                        onChange={(e) =>
                          onFilaChange(i, "observacionesSecretaria", e.target.value)
                        }
                        placeholder="Discrepancia física..."
                        className="w-full p-1 border border-red-200 rounded text-[10px] bg-red-50/30"
                        rows={1}
                      />
                    </div>
                  )}
                </td>

                <td className="p-3">
                  <select
                    value={claveServicioRecepcion(inst.tipoServicio)}
                    disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || inst.calibracionIniciada || inst.certificadoAprobado}
                    onChange={(e) => onFilaChange(i, "tipoServicio", e.target.value)}
                    className="w-full p-1 border border-slate-200 rounded"
                  >
                    <option value="">Seleccione servicio</option>
                    {tiposServicioRecepcion([
                      ...tarifasActivas.filter((t) => claveInstrumentoRecepcion(t.Instrumento) === claveInstrumentoRecepcion(inst.instrumento))
                        .map((t) => t.tipoServicio),
                      inst.tipoServicio,
                    ]).map(([tipo, etiqueta]) => (
                      <option key={tipo} value={tipo}>{etiqueta}</option>
                    ))}
                  </select>
                </td>

                <td className="p-3 text-slate-600">
                  {tecnicosInstrumentos
                    .filter((asignacion) => asignacion.item === (inst.item ?? i + 1))
                    .map((asignacion) => asignacion.nombreTecnico.trim())
                    .filter(Boolean)
                    .filter((nombre, indice, nombres) => nombres.indexOf(nombre) === indice)
                    .join(", ") || <span className="text-slate-400">Sin asignar</span>}
                </td>

                <td className="p-2">
                  <input
                    value={inst.marca}
                    disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || (inst.certificadoAprobado && Boolean(inst.datosAprobadosOriginales?.marca?.trim()))}
                    onChange={(e) => onFilaChange(i, "marca", e.target.value)}
                    className="w-full p-1 border border-slate-200 rounded"
                  />
                </td>

                <td className="p-2">
                  <input
                    value={inst.modelo}
                    disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || (inst.certificadoAprobado && Boolean(inst.datosAprobadosOriginales?.modelo?.trim()))}
                    onChange={(e) => onFilaChange(i, "modelo", e.target.value)}
                    className="w-full p-1 border border-slate-200 rounded"
                  />
                </td>

                <td className="p-2">
                  <input
                    value={inst.serie}
                    disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || (inst.certificadoAprobado && Boolean(inst.datosAprobadosOriginales?.serie?.trim()))}
                    onChange={(e) => onFilaChange(i, "serie", e.target.value)}
                    className="w-full p-1 border border-slate-200 rounded font-mono text-[11px]"
                  />
                </td>

                <td className="p-2">
                  <input
                    value={inst.codigoInterno}
                    disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || (inst.certificadoAprobado && Boolean(inst.datosAprobadosOriginales?.codigoInterno?.trim()))}
                    onChange={(e) => onFilaChange(i, "codigoInterno", e.target.value)}
                    className="w-full p-1 border border-slate-200 rounded font-mono text-[11px]"
                  />
                </td>

                <td className="p-2 bg-indigo-50/5">
                  <input
                    value={inst.resolucion}
                    disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || (inst.certificadoAprobado && Boolean(inst.datosAprobadosOriginales?.resolucion?.trim()))}
                    onChange={(e) => onFilaChange(i, "resolucion", e.target.value)}
                    placeholder="0.01"
                    className="w-full p-1.5 border border-slate-200 rounded text-center"
                  />
                </td>

                <td className="p-3 bg-indigo-50/5 text-center whitespace-nowrap">
                  <label className="inline-flex items-center gap-1 mr-2 text-[10px] font-semibold text-slate-600">
                    INT
                    <input
                      type="checkbox"
                      checked={inst.sensorInt}
                      disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || inst.certificadoAprobado}
                      onChange={(e) => onFilaChange(i, "sensorInt", e.target.checked)}
                      aria-label={`Sensor de temperatura interno del instrumento ${inst.instrumento || i + 1}`}
                    />
                  </label>
                  <label className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-600">
                    EXT
                    <input
                      type="checkbox"
                      checked={inst.sensorExt}
                      disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || inst.certificadoAprobado}
                      onChange={(e) => onFilaChange(i, "sensorExt", e.target.checked)}
                      aria-label={`Sensor de temperatura externo del instrumento ${inst.instrumento || i + 1}`}
                    />
                  </label>
                </td>

              <td className={`p-2 text-center border-2 ${
                [inst.ibcE_in, inst.ibcT_in, inst.ibcD_in, inst.ibcA_in].some((valor) => valor === false)
                  ? "border-red-500 bg-red-50"
                  : "border-transparent bg-indigo-50/5"
              }`}>
                  <div className="flex flex-col gap-1.5 items-center justify-center">
                    {/* FILA 1: ENTRADA */}
                    <div className="flex gap-1" role="group" aria-label={`IBC de entrada del instrumento ${inst.instrumento || i + 1}`} title="IBC de entrada: E, T, D y A">
                      {(["E", "T", "D", "A"] as const).map((k) => {
                        const key = `ibc${k}_in` as keyof FilaInstrumento;
                        const val = inst[key] as boolean | null;
                        
                        // Lógica de ciclo: Null -> True(Verde) -> False(Rojo) -> Null
                        const nextVal = val === null ? true : val === true ? false : null;
                        const colorClass = val === true ? "bg-emerald-500 border-emerald-600 text-white shadow-inner" : val === false ? "bg-red-500 border-red-600 text-white shadow-inner" : "bg-slate-100 border-slate-300 text-slate-400";
                        
                        return (
                          <button
                            key={`in-${k}`}
                            type="button"
                            onClick={() => onFilaChange(i, key, nextVal)}
                            disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || inst.calibracionIniciada}
                            aria-pressed={val !== null}
                            aria-label={`${k}: ${val === true ? "conforme" : val === false ? "hallazgo" : "pendiente"}`}
                            title={`${k}: ${val === true ? "conforme" : val === false ? "hallazgo" : "pendiente"}`}
                            className={`w-5 h-5 rounded-[4px] font-black border text-[9px] flex items-center justify-center transition-all ${inst.calibracionIniciada ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'} ${colorClass}`}
                          >
                            {k}
                          </button>
                        );
                      })}
                    </div>
                    {(() => {
                      const entrada = [inst.ibcE_in, inst.ibcT_in, inst.ibcD_in, inst.ibcA_in];
                      const tieneHallazgo = entrada.some((valor) => valor === false);
                      const completa = entrada.every((valor) => typeof valor === "boolean");
                      return (
                        <span
                          role="status"
                          className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${
                            tieneHallazgo
                              ? "bg-red-100 text-red-800"
                              : completa
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {tieneHallazgo
                            ? completa ? "IBC completo con hallazgo" : "IBC pendiente con hallazgo"
                            : completa ? "IBC completo" : "IBC pendiente"}
                        </span>
                      );
                    })()}
                    {/* FILA 2: SALIDA */}
                    <div className="flex gap-1" title="Estado de Salida">
                      {(["E", "T", "D", "A"] as const).map((k) => {
                        const key = `ibc${k}_out` as keyof FilaInstrumento;
                        const val = inst[key] as boolean | null;
                        
                        const nextVal = val === null ? true : val === true ? false : null;
                        const colorClass = val === true ? "bg-emerald-500 border-emerald-600 text-white shadow-inner" : val === false ? "bg-red-500 border-red-600 text-white shadow-inner" : "bg-slate-100 border-slate-300 text-slate-400";
                        
                        return (
                          <button
                            key={`out-${k}`}
                            type="button"
                            onClick={() => onFilaChange(i, key, nextVal)}
                            className={`w-5 h-5 rounded-[4px] font-black border text-[9px] flex items-center justify-center transition-all cursor-pointer ${colorClass}`}
                          >
                            {k}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </td>

                <td className="p-2">
                  <input
                    value={inst.estampilla}
                    disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || inst.calibracionIniciada || inst.certificadoAprobado}
                    onChange={(e) => onFilaChange(i, "estampilla", e.target.value)}
                    placeholder="USC-"
                    className="w-full p-1 border border-slate-200 rounded font-mono text-[11px]"
                  />
                </td>

                <td className="p-2">
                  {([inst.ibcE_in, inst.ibcT_in, inst.ibcD_in, inst.ibcA_in].some((valor) => valor === false)) && (
                  <label htmlFor={`observaciones-ibc-${i}`} className="mb-1 block text-[9px] font-bold text-red-700">
                      Hallazgo IBC: descripción obligatoria
                    </label>
                  )}
                  <input
                    id={`observaciones-ibc-${i}`}
                    value={inst.observaciones}
                    disabled={inst.estadoCalibracion === "NO_CALIBRABLE" || inst.certificadoAprobado}
                    onChange={(e) => onFilaChange(i, "observaciones", e.target.value)}
                    placeholder={([inst.ibcE_in, inst.ibcT_in, inst.ibcD_in, inst.ibcA_in].some((valor) => valor === false)) ? "Describa el hallazgo para poder asignar" : "Notas técnicas..."}
                    className={`w-full p-1 rounded ${([inst.ibcE_in, inst.ibcT_in, inst.ibcD_in, inst.ibcA_in].some((valor) => valor === false) && !inst.observaciones.trim()) ? "border border-red-500 bg-red-50" : "border border-slate-200"}`}
                  />
                </td>

                <td className="p-2 text-center">
                  {puedeRegistrar && inst.estadoCalibracion === "NO_CALIBRABLE" ? (
                    <div className="flex flex-col items-center gap-1">
                      <span className="max-w-40 text-[9px] text-amber-800" title={inst.motivoNoCalibrable ?? ""}>{inst.motivoNoCalibrable}</span>
                      <button type="button" onClick={() => onReactivarFila(i)} disabled={inst.calibracionIniciada || inst.certificadoAprobado} className="rounded-lg border border-emerald-200 bg-white px-2 py-1.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-40">Habilitar de nuevo</button>
                    </div>
                  ) : puedeRegistrar && (
                  <button
                    type="button"
                    onClick={() => onEliminarFila(i)}
                    disabled={inst.calibracionIniciada || inst.certificadoAprobado || Boolean(inst.estampilla.trim())}
                    aria-label={inst.certificadoAprobado ? "No se puede marcar como no calibrable: el certificado ya fue aprobado" : inst.calibracionIniciada ? "No se puede marcar como no calibrable: la calibración ya inició" : inst.estampilla.trim() ? "No se puede marcar como no calibrable: ya tiene una estampilla registrada" : "Marcar como no calibrable: conserva el registro y exige motivo"}
                    title={inst.certificadoAprobado ? "No se puede marcar como no calibrable: el certificado ya fue aprobado" : inst.calibracionIniciada ? "No se puede marcar como no calibrable: la calibración ya inició" : inst.estampilla.trim() ? "No se puede marcar como no calibrable: ya tiene una estampilla registrada" : "Marcar como no calibrable: conserva el registro y exige motivo"}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1.5 text-red-700 hover:bg-red-50 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Ban size={13} aria-hidden="true" />
                    <span className="text-[10px] font-semibold whitespace-nowrap">Marcar no calibrable</span>
                  </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// 3.7 InspeccionYFirmasSection
const InspeccionYFirmasSection = ({
  accesorios,
  pruebasCompletas,
  observacionesPruebas,
  nombreQuienCalibra,
  nombreQuienRecibeServicio,
  onUpdateGeneral,
}: InspeccionYFirmasSectionProps) => {
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
      <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm md:col-span-1">
        <div className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3 border-l-[3px] border-[#5680F9] pl-2">
          Accesorios e Inspección
        </div>
        <textarea
          value={accesorios}
          onChange={(e) => onUpdateGeneral("accesorios", e.target.value)}
          placeholder="Describa los accesorios entregados..."
          className="w-full p-2 border border-slate-200 rounded-xl text-xs outline-none mb-3 font-normal"
          rows={2}
        />
        <div className="flex gap-4 items-center">
          <span className="text-[10px] font-bold text-slate-400 uppercase">Estado:</span>
          <label className="inline-flex items-center text-xs font-bold text-slate-700 cursor-pointer">
            <input
              type="radio"
              name="estadoAcc"
              value="Bueno"
              checked={accesorios.includes("Bueno")}
              onChange={(e) => {
                const nuevo = e.target.value;
                onUpdateGeneral("accesorios", `Accesorios: ${nuevo} - ${accesorios.replace(/Accesorios: (Bueno|Malo) - /, "")}`);
              }}
              className="mr-1"
            />{" "}
            Bueno (✓)
          </label>
          <label className="inline-flex items-center text-xs font-bold text-slate-700 cursor-pointer">
            <input
              type="radio"
              name="estadoAcc"
              value="Malo"
              checked={accesorios.includes("Malo")}
              onChange={(e) => {
                const nuevo = e.target.value;
                onUpdateGeneral("accesorios", `Accesorios: ${nuevo} - ${accesorios.replace(/Accesorios: (Bueno|Malo) - /, "")}`);
              }}
              className="mr-1"
            />{" "}
            Malo (✗)
          </label>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <div className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3 border-l-[3px] border-[#5680F9] pl-2">
          Cierre Técnico Metrólogo
        </div>
        <div className="flex flex-col gap-2">
          <label className="block text-[10px] font-bold text-slate-400 uppercase">
            ¿Pruebas a equipos de pesaje?
          </label>
          <select
            value={pruebasCompletas ? "SI" : "NO"}
            onChange={(e) => {
              const val = e.target.value;
              onUpdateGeneral("pruebasCompletas", val === "SI");
            }}
            className="w-full px-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-white"
          >
            <option value="">Seleccione...</option>
            <option value="SI">SÍ</option>
            <option value="NO">NO</option>
          </select>
          {!pruebasCompletas && (
            <input
              value={observacionesPruebas}
              onChange={(e) => onUpdateGeneral("observacionesPruebas", e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-white"
              placeholder="Si la respuesta es NO, ¿Por qué?"
            />
          )}
          <input
            value={nombreQuienCalibra}
            readOnly
            className="w-full px-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-white mt-1"
            placeholder="Los nombres se toman de las asignaciones de la OT"
          />
          <span className="text-[10px] text-slate-400">Técnicos asignados en la OT, separados por coma.</span>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <div className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3 border-l-[3px] border-[#5680F9] pl-2">
          Cierre de Servicio
        </div>
        <div className="flex flex-col gap-2.5">
          <div className="h-7" />
          <input
            value={nombreQuienRecibeServicio}
            onChange={(e) => onUpdateGeneral("nombreQuienRecibeServicio", e.target.value)}
            className="w-full px-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-white"
            placeholder="Nombre quién recibe el servicio"
          />
        </div>
      </div>
    </div>
  );
};

// 3.8 FormFooterActions
const FormFooterActions = ({
  actaGuardada,
  onGenerarActa,
  guardando = false,
}: FormFooterActionsProps) => {
  const { can } = usePermissions();
  const puedeGenerarActa = can("recepcion_de_equipos", "generar_acta");
  return (
    <>
      <div className="flex items-center justify-between p-5 rounded-2xl border border-slate-100 bg-white shadow-sm flex-wrap gap-4">
        <div>
          <div className="text-sm font-bold text-slate-700 border-l-[3px] border-[#5680F9] pl-2">
            Repositorio de Calidad USC
          </div>
          <div className="text-xs text-slate-400 mt-1 pl-2">
            Almacenando cambios bajo auditoría del sistema.
          </div>
        </div>
        {puedeGenerarActa && (
        <button
          onClick={onGenerarActa}
          disabled={guardando}
          className={`flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold text-white shadow-sm border-none ${
            guardando ? "bg-slate-400 cursor-not-allowed" : "bg-[#5680F9] hover:bg-[#4069E2] cursor-pointer"
          }`}
        >
          <FileText size={15} /> {guardando ? "Guardando..." : "Guardar Formato R-CM010"}
        </button>
        )}
      </div>

      {actaGuardada && (
        <div className="rounded-2xl p-5 bg-emerald-50 border border-emerald-100 flex items-center gap-3">
          <CheckCircle size={20} className="text-[#22C55E]" />
          <div className="text-xs text-emerald-800 font-bold">
            Estructura indexada correctamente en el sistema interno de metrología.
          </div>
        </div>
      )}
    </>
  );
};

// ============================================================
// 4. COMPONENTE PADRE PRINCIPAL
// ============================================================
import {
  getRecepcionesEnriquecidas,
  getRecepcionPorId,
  obtenerSolicitantesDeRecepcion,
  crearRecepcion,
  actualizarRecepcion,
  eliminarInstrumentoRecepcionConMotivo,
  reactivarInstrumentoRecepcion,
  eliminarRecepcion,
  getHistorialRecepcion,
  type HistorialCambioItem,
} from "@/app/action_module/recepciones";
export function MainRenderers() {
  // --- Estado global por tabla (solo se re-renderiza si esa tabla cambia) ---
  const recepcionesEquipo = useDbTable("recepciones_equipo");
  const cotizacionesStore = useDbTable("cotizaciones");
  const tarifasStore = useDbTable("tarifas");
  const { loadTable } = useDbActions();
  const { data: session } = useSession();
  const nombreUsuarioSesion = session?.user?.name ?? "";
  const { can } = usePermissions();
  const puedeRegistrar = can("recepcion_de_equipos", "registrar");
  const { estado: estadoPlantillas, todasCompletas: plantillasCompletas } = usePlantillasOperativas();

  // --- Estado local del componente ---
  const [selectedRecepcionId, setSelectedRecepcionId] = useState<string | null>(null);
  const [cargandoRecepcion, setCargandoRecepcion] = useState(false);
  const [solicitantes, setSolicitantes] = useState<SolicitanteRecepcion[]>([]);
  const [cargandoSolicitantes, setCargandoSolicitantes] = useState(false);
  const [formulario, setFormulario] = useState<FormularioRecepcion>({
    solicitante: "",
    nombreQuienEntrega: "",
    cotizacionCodigo: "",
    ordenTrabajoCodigo: "",
    sitioCalibracion: "",
    fechaRecepcion: new Date().toISOString().split("T")[0],
    fechaSalida: "",
    nombreQuienRecibe: "",
    nombreQuienEmpaca: "",
    accesorios: "",
    pruebasCompletas: true,
    observacionesPruebas: "",
    nombreQuienCalibra: "",
    nombreQuienRecibeServicio: "",
    instrumentos: [crearFilaInstrumentoVacia()],
  });

  // Filtros
  const [filtroMes, setFiltroMes] = useState<string>("all");
  const [filtroAnio, setFiltroAnio] = useState<string>(new Date().getFullYear().toString());
  const [filtroDia, setFiltroDia] = useState<string>("");

  // Estado de guardado
  const [actaGuardada, setActaGuardada] = useState(false);
  const [toast, setToast] = useState("");
  const [guardando, setGuardando] = useState(false);

  // Trazabilidad / edición
  const [recepcionActual, setRecepcionActual] = useState<RecepcionEquipoModel | null>(null);
  const [historialAbierto, setHistorialAbierto] = useState(false);
  const [historialItems, setHistorialItems] = useState<HistorialCambioItem[]>([]);
  const [cargandoHistorial, setCargandoHistorial] = useState(false);

  const [retiro, setRetiro] = useState<
    { tipo: "recepcion" } | { tipo: "instrumento"; idInstrumento: number; nombre: string; identificador: string } | null
  >(null);
  const [motivoRetiro, setMotivoRetiro] = useState("");
  const [observacionesRetiro, setObservacionesRetiro] = useState("");
  const [errorRetiro, setErrorRetiro] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);

  // Los campos raíz identifican el grupo aunque la OT esté pendiente.
  const esEdicionAtada =
    selectedRecepcionId !== null &&
    selectedRecepcionId !== "NUEVA" &&
    Boolean(recepcionActual?.idOrdenTrabajo || recepcionActual?.idCotizacion);
  const tecnicosInstrumentos = recepcionActual?.ordenTrabajo?.tecnicosInstrumentos ?? [];
  const nombresTecnicosAsignados = [...new Set(
    tecnicosInstrumentos.map((asignacion) => asignacion.nombreTecnico.trim()).filter(Boolean)
  )].join(", ");

  // --- Helpers ---
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3000);
  }, []);

  useEffect(() => {
    for (const tabla of ["cotizaciones", "ordenes_trabajo", "tarifas"] as const) {
      void loadTable(tabla);
    }
  }, [loadTable]);

  const recargarVinculados = useCallback(() => Promise.all([
    loadTable("recepciones_equipo", true),
    loadTable("cotizaciones", true),
    loadTable("ordenes_trabajo", true),
  ]), [loadTable]);

  // --- Derivaciones desde dbState ---
  // Lista de recepciones enriquecidas (server action)
  const [recepcionesEnriquecidas, setRecepcionesEnriquecidas] = useState<RecepcionConInfo[]>([]);
  const [cargandoListadoRecepciones, setCargandoListadoRecepciones] = useState(true);
  const cargandoRecepcionesStore = useDbLoading("recepciones_equipo");
  const cargandoCotizacionesStore = useDbLoading("cotizaciones");
  const cargandoOTsStore = useDbLoading("ordenes_trabajo");
  const cargandoTarifasStore = useDbLoading("tarifas");
  useModuleSplashReady("recepcion", !cargandoListadoRecepciones && !cargandoRecepcionesStore && !cargandoCotizacionesStore && !cargandoOTsStore && !cargandoTarifasStore);

  useEffect(() => {
    let activo = true;
    const temporizador = window.setTimeout(() => {
      getRecepcionesEnriquecidas()
        .then((data) => {
          if (activo) setRecepcionesEnriquecidas(data);
        })
        .catch((error) => console.error("Error actualizando recepciones:", error))
        .finally(() => {
          if (activo) setCargandoListadoRecepciones(false);
        });
    }, 120);
    return () => {
      activo = false;
      window.clearTimeout(temporizador);
    };
  }, [recepcionesEquipo]);

  // El endpoint enriquecido ya contiene la fecha usada por la lista.
  const aniosDisponibles = useMemo(() => {
    const set = new Set<string>();
    recepcionesEnriquecidas.forEach((recepcion) => {
      const anio = recepcion.fecha?.slice(0, 4);
      if (anio) set.add(anio);
    });
    return Array.from(set).sort((a, b) => Number(b) - Number(a));
  }, [recepcionesEnriquecidas]);

  const { filtrados: recepcionesPorClienteYCotizacion, controles: filtrosComerciales } =
    useFiltrosClienteCotizacion(recepcionesEnriquecidas, referenciaComercialRecepcion);

  // Tarifas disponibles para autocomplete
  const tarifasDisponibles = tarifasStore || [];

  // Cotizaciones para sincronizar los detalles visibles por unidad.
  const cotizaciones = useMemo(() => cotizacionesStore ?? [], [cotizacionesStore]);



  // --- Filtrado de recepciones ---
  const recepcionesFiltradas = useMemo(() => {
    return recepcionesPorClienteYCotizacion.filter((r) => {
      if (filtroDia) {
        return r.fecha === filtroDia;
      }
      const [anio, mes] = r.fecha.split("-");
      const coincideAnio = filtroAnio === "all" || anio === filtroAnio;
      const coincideMes = filtroMes === "all" || mes === filtroMes;
      return coincideAnio && coincideMes;
    });
  }, [recepcionesPorClienteYCotizacion, filtroDia, filtroAnio, filtroMes]);

  // --- Funciones del formulario ---
  const handleUpdateGeneral = useCallback((field: string, value: string | boolean) => {
    setFormulario((prev) => ({
      ...prev,
      ...(field === "solicitante" && { idCliente: undefined }),
      [field]: value,
    }));
  }, []);
  const seleccionarSolicitante = useCallback((cliente?: SolicitanteRecepcion) => {
    setFormulario((prev) => ({ ...prev, idCliente: cliente?.idCliente, solicitante: cliente?.razonSocial ?? "" }));
  }, []);

  const handleFilaChange = useCallback(
    (index: number, propiedad: keyof FilaInstrumento, valor: FilaInstrumento[keyof FilaInstrumento]) => {
      setFormulario((prev) => {
        const instrumentos = [...prev.instrumentos];
        const cambios: Partial<FilaInstrumento> = { [propiedad]: valor };
        if (propiedad === "instrumento") {
          const activas = (tarifasStore ?? []).filter((tarifa) => tarifa.estado === "ACTIVO");
          const elegida = activas.find((tarifa) => opcionTarifaRecepcion(tarifa) === textoUnaLineaRecepcion(String(valor)));
          const coincidencias = elegida ? [elegida] : activas.filter((tarifa) =>
            claveInstrumentoRecepcion(tarifa.Instrumento) === claveInstrumentoRecepcion(String(valor)));
          const tipos = tiposServicioRecepcion(coincidencias.map((tarifa) => tarifa.tipoServicio));
          if (elegida) cambios.instrumento = elegida.Instrumento;
          cambios.tipoServicio = tipos.length === 1 ? coincidencias[0].tipoServicio : "";
          cambios.idTarifaSeleccionada = coincidencias.length === 1 ? coincidencias[0].idTarifa : undefined;
        }
        if (propiedad === "tipoServicio") {
          const coincidencias = tarifasStore.filter((tarifa) => tarifa.estado === "ACTIVO" &&
            claveInstrumentoRecepcion(tarifa.Instrumento) === claveInstrumentoRecepcion(instrumentos[index].instrumento) &&
            claveServicioRecepcion(tarifa.tipoServicio) === claveServicioRecepcion(String(valor)));
          const seleccionada = coincidencias.find((tarifa) => tarifa.idTarifa === instrumentos[index].idTarifaSeleccionada);
          cambios.idTarifaSeleccionada = seleccionada?.idTarifa ??
            (coincidencias.length === 1 ? coincidencias[0].idTarifa : undefined);
        }
        instrumentos[index] = { ...instrumentos[index], ...cambios } as FilaInstrumento;
        return { ...prev, instrumentos };
      });
    },
    [tarifasStore]
  );

  const agregarFilaInstrumento = useCallback(() => {
    setFormulario((prev) => ({
      ...prev,
      instrumentos: [...prev.instrumentos, crearFilaInstrumentoVacia()],
    }));
    showToast("Instrumento agregado al formulario. Consolida la recepción para actualizar la cotización y la OT.");
  }, [showToast]);

  const eliminarFilaInstrumento = useCallback(
    (index: number) => {
      const fila = formulario.instrumentos[index];

      if (fila?.idInstrumento && recepcionActual?.idRecepcion) {
        setMotivoRetiro("");
        setObservacionesRetiro("");
        setErrorRetiro("");
        setRetiro({
          tipo: "instrumento",
          idInstrumento: fila.idInstrumento,
          nombre: fila.instrumento,
          identificador: fila.estampilla || fila.serie,
        });
        return;
      }

      setFormulario((prev) => {
        if (prev.instrumentos.length <= 1) {
          showToast("⚠️ El formato debe contener al menos un instrumento.");
          return prev;
        }
        const filtrados = prev.instrumentos.filter((_, idx) => idx !== index);
        return { ...prev, instrumentos: filtrados };
      });
    },
    [formulario.instrumentos, recepcionActual, showToast]
  );

  const volverALista = useCallback(() => {
    setSelectedRecepcionId(null);
    setFormulario({
      solicitante: "",
      nombreQuienEntrega: "",
      cotizacionCodigo: "",
      ordenTrabajoCodigo: "",
      sitioCalibracion: "",
      fechaRecepcion: new Date().toISOString().split("T")[0],
      fechaSalida: "",
      nombreQuienRecibe: "",
      nombreQuienEmpaca: "",
      accesorios: "",
      pruebasCompletas: true,
      observacionesPruebas: "",
      nombreQuienCalibra: "",
      nombreQuienRecibeServicio: "",
      instrumentos: [crearFilaInstrumentoVacia()],
    });
    setRecepcionActual(null);
    setActaGuardada(false);
  }, []);


  // --- Cargar una recepción existente para editar ---
  const cargarRecepcion = useCallback(
    async (recepcionLista: RecepcionEquipoModel) => {
      setSelectedRecepcionId(recepcionLista.codigo || `REC-${recepcionLista.idRecepcion}`);
      setRecepcionActual(null);
      setCargandoRecepcion(true);
      let recepcion: RecepcionEquipoModel;
      try {
        recepcion = await getRecepcionPorId(recepcionLista.idRecepcion);
      } catch (error) {
        console.error('No se pudo cargar la recepción seleccionada:', error);
        setSelectedRecepcionId(null);
        showToast('❌ No se pudo cargar la recepción completa. Intenta de nuevo.');
        setCargandoRecepcion(false);
        return;
      }
      // Mapear a formulario
      const cotizacionCodigo = recepcion.cotizacion?.codigo || "";
      const ordenTrabajoCodigo = recepcion.ordenTrabajo?.codigo || "";
      // Instrumentos
     const instrumentos = (recepcion.instrumentos || []).map((det) => {
        // Parseamos el JSON asumiendo que tiene la nueva estructura { entrada: {}, salida: {} }
        // Se usa 'as any' o una interfaz específica si la tienes definida para det.estadoIBC
        const estadoIBC = det.estadoIBC as {
          entrada?: Record<string, boolean | null>;
          salida?: Record<string, boolean | null>;
          E?: boolean | null; T?: boolean | null; D?: boolean | null; A?: boolean | null;
        } | null;
        const sitio = recepcion.sitioCalibracion ?? "LABORATORIO";
        const detallesCotizacion = (recepcion.cotizacion?.detalles ??
          cotizaciones.find((cotizacion) => cotizacion.idCotizacion === recepcion.idCotizacion)?.detalles ?? [])
          .filter((detalle) => (detalle.sitio ?? "LABORATORIO") === sitio);
        const porNombre = detallesCotizacion.filter((detalle) =>
          detalle.equipoDescripcion.trim().toLowerCase() === det.instrumento.trim().toLowerCase());
        const porUnidad = det.idUnidad
          ? detallesCotizacion.find((detalle) => detalle.idUnidades?.includes(det.idUnidad!))
          : undefined;
        const detalleCotizacion = porUnidad ?? (porNombre.length === 1 ? porNombre[0] : undefined);

        return {
          id: generarIdUnico(),
          idInstrumento: det.idInstrumento,
          idUnidad: det.idUnidad,
          calibracionIniciada: det.calibracionIniciada ?? false,
          certificadoAprobado: det.certificadoAprobado ?? false,
          datosAprobadosOriginales: {
            marca: det.marca ?? "", modelo: det.modelo ?? "", serie: det.serie ?? "",
            codigoInterno: det.codigoInventario ?? "", resolucion: det.resolucion ?? "",
          },
          estadoCalibracion: det.estadoCalibracion ?? null,
          motivoNoCalibrable: det.motivoNoCalibrable ?? null,
          item: det.item ?? null,
          instrumento: det.instrumento || "",
          tipoServicio: detalleCotizacion?.tipoServicio || "",
          marca: det.marca || "",
          modelo: det.modelo || "",
          serie: det.serie || "",
          codigoInterno: det.codigoInventario || "",
          resolucion: det.resolucion || "",
          
          // 🟢 ASIGNACIÓN CORREGIDA: Mapeamos hacia _in y _out
          ibcE_in: estadoIBC?.entrada?.E ?? estadoIBC?.E ?? null,
          ibcT_in: estadoIBC?.entrada?.T ?? estadoIBC?.T ?? null,
          ibcD_in: estadoIBC?.entrada?.D ?? estadoIBC?.D ?? null,
          ibcA_in: estadoIBC?.entrada?.A ?? estadoIBC?.A ?? null,
          
          ibcE_out: estadoIBC?.salida?.E ?? null,
          ibcT_out: estadoIBC?.salida?.T ?? null,
          ibcD_out: estadoIBC?.salida?.D ?? null,
          ibcA_out: estadoIBC?.salida?.A ?? null,
          
          sensorInt: det.sensorInt ?? false,
          sensorExt: det.sensorExt ?? false,
          estampilla: det.estampilla || "",
          observaciones: det.observaciones || "",
          verificadoExcel: true,
          observacionesSecretaria: "",
          idTarifaSeleccionada: undefined,
        };
      });

      setFormulario({
        solicitante: recepcion.solicitante || "",
        nombreQuienEntrega: recepcion.nombreEntrega || "",
        cotizacionCodigo,
        ordenTrabajoCodigo,
        sitioCalibracion:
          recepcion.sitioCalibracion === "CLIENTE"
            ? "Instalaciones del cliente"
            : recepcion.sitioCalibracion === "LABORATORIO"
            ? "Laboratorio permanente"
            : recepcion.sitioCalibracion === "INTERNO_USC" ? "Interno USC" : "",
        fechaRecepcion: recepcion.fechaRecepcion
          ? new Date(recepcion.fechaRecepcion).toISOString().split("T")[0]
          : "",
        fechaSalida: recepcion.fechaSalida
          ? new Date(recepcion.fechaSalida).toISOString().split("T")[0]
          : "",
        nombreQuienRecibe: recepcion.nombreRecibe || "",
        nombreQuienEmpaca: recepcion.nombreEmpaca || "",
        accesorios: recepcion.accesorios || "",
        pruebasCompletas: recepcion.pruebasCompletas ?? true,
        observacionesPruebas: recepcion.observacionesPruebas || "",
        nombreQuienCalibra: recepcion.nombreCalibra || "",
        nombreQuienRecibeServicio: recepcion.nombreRecibeServicio || "",
        instrumentos: instrumentos.length > 0 ? instrumentos : [crearFilaInstrumentoVacia()],
      });

      setRecepcionActual(recepcion);
      setActaGuardada(false);
      setCargandoRecepcion(false);
    },
    [cotizaciones, showToast]
  );

  // --- Inicializar nueva recepción ---
  const inicializarNuevaRecepcion = useCallback(() => {
    if (!plantillasCompletas) {
      showToast("⚠️ Las plantillas de documento no están completas. Configúrelas en Administración → Plantillas.");
      return;
    }
    const hoy = new Date().toISOString().split("T")[0];
    setSelectedRecepcionId("NUEVA");
    setFormulario({
      solicitante: "",
      nombreQuienEntrega: "",
      cotizacionCodigo: "",
      ordenTrabajoCodigo: "",
      sitioCalibracion: "",
      fechaRecepcion: hoy,
      fechaSalida: "",
      nombreQuienRecibe: "",
      nombreQuienEmpaca: "",
      accesorios: "",
      pruebasCompletas: true,
      observacionesPruebas: "",
      nombreQuienCalibra: "",
      nombreQuienRecibeServicio: "",
      instrumentos: [crearFilaInstrumentoVacia()],
    });
    setRecepcionActual(null);
    setActaGuardada(false);
    setCargandoSolicitantes(true);
    void obtenerSolicitantesDeRecepcion()
      .then(setSolicitantes)
      .catch(() => showToast("No se pudieron cargar los solicitantes. Vuelva a abrir el formulario para intentar de nuevo."))
      .finally(() => setCargandoSolicitantes(false));
  }, [showToast, plantillasCompletas]);

  // --- Volver a la lista ---
  // --- Mutación: Guardar recepción ---
const handleGenerarActa = useCallback(async () => {
    if (!plantillasCompletas) {
      showToast("⚠️ Las plantillas de documento no están completas. Configúrelas en Administración → Plantillas.");
      return;
    }
    const altaIndependiente = selectedRecepcionId === "NUEVA" &&
      !formulario.cotizacionCodigo.trim() && !formulario.ordenTrabajoCodigo.trim();
    if (altaIndependiente && !formulario.idCliente) {
      showToast("Seleccione un solicitante registrado para guardar la recepción.");
      return;
    }
    const filaSinInstrumento = formulario.instrumentos.findIndex((fila) => !fila.instrumento.trim());
    if (filaSinInstrumento >= 0) {
      showToast(`Selecciona el instrumento de la fila ${filaSinInstrumento + 1} o retira esa fila antes de consolidar.`);
      return;
    }
    const filasActivas = formulario.instrumentos.filter((fila) => fila.estadoCalibracion !== "NO_CALIBRABLE");
    if (selectedRecepcionId !== "NUEVA" && filasActivas.length === 0) {
      showToast("Todos los instrumentos están marcados como no calibrables. Habilita uno para editar y guardar la recepción.");
      return;
    }
    const filaIBCsinDescripcion = filasActivas.findIndex((fila) =>
      [fila.ibcE_in, fila.ibcT_in, fila.ibcD_in, fila.ibcA_in].some((valor) => valor === false) &&
      !fila.observaciones.trim()
    );
    if (filaIBCsinDescripcion >= 0) {
      showToast(`Describe el hallazgo del IBC en rojo en la fila ${filaIBCsinDescripcion + 1}.`);
      return;
    }
    // 🟢 1. EVALUACIÓN NO BLOQUEANTE (Soft Validation)
    // Verificamos si la cabecera tiene lo mínimo
    const cabeceraLista = Boolean(formulario.fechaRecepcion);

    // Verificamos si TODOS los instrumentos cumplen las reglas
    const instrumentosValidos = filasActivas.length > 0 && filasActivas.every((inst) => {
      const basicosLlenos = !!(inst.instrumento && inst.marca && inst.modelo && inst.serie && inst.codigoInterno && inst.resolucion);
      const entradaDiligenciada = inst.ibcE_in !== null && inst.ibcT_in !== null && inst.ibcD_in !== null && inst.ibcA_in !== null;
      
      return basicosLlenos && entradaDiligenciada;
    });

    const cumpleRequisitosCompletos = cabeceraLista && instrumentosValidos;
    const salidaCompleta = Boolean(
      formulario.fechaSalida &&
      formulario.nombreQuienEmpaca.trim() &&
      /^Accesorios: (Bueno|Malo) -\s*\S/i.test(formulario.accesorios) &&
      formulario.nombreQuienRecibeServicio.trim() &&
      filasActivas.length > 0 &&
      filasActivas.every((inst) =>
        [inst.ibcE_out, inst.ibcT_out, inst.ibcD_out, inst.ibcA_out].every(
          (valor) => typeof valor === "boolean"
        )
      )
    );
    const estadoCalculado = !cumpleRequisitosCompletos
      ? "BORRADOR"
      : salidaCompleta
      ? "ENTREGADO"
      : "RECIBIDO";

    const habilitaAsignacion = cabeceraLista && filasActivas.some((inst) =>
      Boolean(inst.estampilla?.trim() && !/^TEMP-/i.test(inst.estampilla.trim())) &&
      [inst.ibcE_in, inst.ibcT_in, inst.ibcD_in, inst.ibcA_in].every((valor) => typeof valor === "boolean")
    );

    try {
      // 🟢 2. CONSTRUCCIÓN DEL PAYLOAD
      const payload = {
        // Indicador dinámico para tu Backend
        estado: estadoCalculado, 
        isNueva: selectedRecepcionId === "NUEVA",
        codigoRecepcionActual: recepcionActual?.codigo,
        // Cabecera
        solicitante: formulario.solicitante,
        idCliente: altaIndependiente ? formulario.idCliente : undefined,
        nombreEntrega: formulario.nombreQuienEntrega || undefined,
        cotizacionCodigo: formulario.cotizacionCodigo || undefined,
        ordenTrabajoCodigo: formulario.ordenTrabajoCodigo || undefined,
        sitioCalibracion: formulario.sitioCalibracion,
        fechaRecepcion: formulario.fechaRecepcion,
        fechaSalida: formulario.fechaSalida || undefined,
        nombreRecibe: formulario.nombreQuienRecibe || nombreUsuarioSesion || undefined,
        nombreEmpaca: formulario.nombreQuienEmpaca || undefined,
        accesorios: formulario.accesorios || undefined,
        pruebasCompletas: formulario.pruebasCompletas,
        observacionesPruebas: formulario.observacionesPruebas || undefined,
        nombreCalibra: nombresTecnicosAsignados || undefined,
        nombreRecibeServicio: formulario.nombreQuienRecibeServicio || undefined,
        
        // Instrumentos con mapeo exacto de Entrada y Salida
        instrumentos: filasActivas.map((inst) => ({
          idLocal: inst.id,
          idInstrumento: inst.idInstrumento,
          idUnidad: inst.idUnidad,
          instrumento: inst.instrumento.trim(),
          tipoServicio: inst.tipoServicio || undefined,
          idTarifa: inst.idTarifaSeleccionada,
          marca: inst.marca || undefined,
          modelo: inst.modelo || undefined,
          serie: inst.serie || undefined,
          codigoInventario: inst.codigoInterno || undefined,
          resolucion: inst.resolucion || undefined,
          sensorInt: inst.sensorInt ?? false,
          sensorExt: inst.sensorExt ?? false,
          estampilla: inst.estampilla || undefined,
          observaciones: inst.observaciones || undefined,
          
          // Estructura JSON para la columna ESTADO_IBC en tu BD
          estadoIBC: {
            entrada: {
              E: inst.ibcE_in,
              T: inst.ibcT_in,
              D: inst.ibcD_in,
              A: inst.ibcA_in
            },
            salida: {
              E: inst.ibcE_out,
              T: inst.ibcT_out,
              D: inst.ibcD_out,
              A: inst.ibcA_out
            }
          }
        })),
      };


      // 🟢 3. LLAMADA AL SERVER ACTION (crear o actualizar según el modo)
      setGuardando(true);
      const esNueva = selectedRecepcionId === "NUEVA" || !recepcionActual;
      const response = esNueva
        ? await crearRecepcion(payload)
        : await actualizarRecepcion(recepcionActual.idRecepcion, payload);

      if (!response.ok) {
        throw new Error(response.error || "Fallo al persistir en el servidor");
      }

      if (response.data) {
        const guardada = response.data;
        setRecepcionActual(guardada);
        setFormulario((anterior) => ({
          ...anterior,
          nombreQuienRecibe: guardada.nombreRecibe ?? anterior.nombreQuienRecibe,
          cotizacionCodigo: guardada.cotizacion?.codigo ?? anterior.cotizacionCodigo,
          ordenTrabajoCodigo: guardada.ordenTrabajo?.codigo ?? anterior.ordenTrabajoCodigo,
          instrumentos: anterior.instrumentos.map((fila, indice) => {
            const persistido = guardada.instrumentos?.find((unidad) =>
              fila.idInstrumento != null ? unidad.idInstrumento === fila.idInstrumento : unidad.item === indice + 1,
            );
            const detalle = guardada.cotizacion?.detalles?.find((linea) =>
              persistido?.idUnidad && linea.idUnidades?.includes(persistido.idUnidad),
            );
            return persistido ? {
              ...fila,
              idInstrumento: persistido.idInstrumento,
              idUnidad: persistido.idUnidad,
              item: persistido.item,
              tipoServicio: detalle?.tipoServicio ?? fila.tipoServicio,
              idTarifaSeleccionada: undefined,
            } : fila;
          }),
        }));
        if (esNueva) setSelectedRecepcionId(String(guardada.idRecepcion));
      }
      setActaGuardada(true);
      showToast(response.data && !response.data.idOrdenTrabajo
        ? response.message || "Recepción guardada. La OT está pendiente de aprobación."
        : habilitaAsignacion && !cumpleRequisitosCompletos
        ? "Recepción guardada. Puedes asignar los instrumentos con estampilla e IBC de entrada completos."
        : estadoCalculado === "ENTREGADO"
          ? "Salida registrada como entregada."
          : response.message || "Recepción guardada correctamente.");

      // Actualizar los datos vigentes después de guardar.
      await recargarVinculados();

      // Si era nueva, lo sacamos a la lista después de guardar
      if (esNueva) {
        setTimeout(() => {
          volverALista();
        }, 1500);
      }
    } catch (error) {
      const mensaje = (error as Error)?.message;
      console.error("Error al guardar recepción:", error);
      showToast(mensaje ? `❌ ${mensaje}` : "❌ Error al persistir los datos en el servidor.");
    } finally {
      setGuardando(false);
    }
  }, [formulario, selectedRecepcionId, recepcionActual, nombresTecnicosAsignados, showToast, volverALista, recargarVinculados, nombreUsuarioSesion, plantillasCompletas]);

  // --- Trazabilidad: cargar historial de cambios de la cotización ---
  const abrirHistorial = useCallback(async () => {
    if (!recepcionActual?.idRecepcion) {
      showToast("⚠️ Guarda la recepción para consultar su trazabilidad.");
      return;
    }
    setHistorialAbierto(true);
    setCargandoHistorial(true);
    try {
      setHistorialItems(await getHistorialRecepcion(recepcionActual.idRecepcion));
    } finally {
      setCargandoHistorial(false);
    }
  }, [recepcionActual, showToast]);

  const confirmarRetiro = useCallback(async () => {
    if (!retiro || !recepcionActual?.idRecepcion || !motivoRetiro.trim() || isDeleting) return;
    const idRecepcion = recepcionActual.idRecepcion;
    const datos = {
      descripcion: motivoRetiro.trim(),
      aprobo: nombreUsuarioSesion || "Sistema",
      observaciones: observacionesRetiro.trim() || null,
    };
    setIsDeleting(true);
    setErrorRetiro("");
    try {
      const res = retiro.tipo === "instrumento"
        ? await eliminarInstrumentoRecepcionConMotivo(idRecepcion, retiro.idInstrumento, datos)
        : await eliminarRecepcion(idRecepcion, datos);
      if (!res.ok) {
        setErrorRetiro(res.error || "No se pudo confirmar el retiro.");
        return;
      }

      setRetiro(null);
      showToast(res.message || (retiro.tipo === "instrumento" ? "Instrumento marcado como no calibrable. Sigue visible en recepción." : "Recepción desactivada."));
      if (retiro.tipo === "recepcion" || res.grupoDesactivado) {
        volverALista();
      } else {
        try {
          const actualizada = await getRecepcionPorId(idRecepcion);
          await cargarRecepcion(actualizada);
        } catch (error) {
          console.error("No se pudo recargar la recepción después del retiro:", error);
        }
      }
      await recargarVinculados();
    } finally {
      setIsDeleting(false);
    }
  }, [retiro, recepcionActual, motivoRetiro, observacionesRetiro, isDeleting, nombreUsuarioSesion, showToast, recargarVinculados, volverALista, cargarRecepcion]);

  const reactivarFilaInstrumento = useCallback(async (index: number) => {
    const fila = formulario.instrumentos[index];
    if (!fila?.idInstrumento || !recepcionActual?.idRecepcion) return;
    setIsDeleting(true);
    try {
      const res = await reactivarInstrumentoRecepcion(recepcionActual.idRecepcion, fila.idInstrumento);
      if (!res.ok) { showToast(`❌ ${res.error || "No se pudo habilitar el instrumento."}`); return; }
      showToast(res.message || "Instrumento habilitado de nuevo.");
      const actualizada = await getRecepcionPorId(recepcionActual.idRecepcion);
      await cargarRecepcion(actualizada);
      await recargarVinculados();
    } finally {
      setIsDeleting(false);
    }
  }, [formulario.instrumentos, recepcionActual, showToast, cargarRecepcion, recargarVinculados]);

  // ============================================================
  // RENDER
  // ============================================================

  return (
    <div className="module-page" style={{ position: "relative" }}>
      <ToastNotification message={toast} />
      <PlantillasIncompletasBanner estado={estadoPlantillas} />

      <HeaderSection
        selectedRecepcionId={selectedRecepcionId}
        onBack={volverALista}
      />

      {selectedRecepcionId === null ? (
        // --- VISTA DE LISTA ---
        <div className="flex flex-col gap-5">
          <FilterBar
            filtrosComerciales={filtrosComerciales}
            filtroAnio={filtroAnio}
            filtroMes={filtroMes}
            filtroDia={filtroDia}
            aniosDisponibles={aniosDisponibles}
            onAnioChange={(anio) => {
              setFiltroAnio(anio);
              setFiltroDia("");
            }}
            onMesChange={(mes) => {
              setFiltroMes(mes);
              setFiltroDia("");
            }}
            onDiaChange={setFiltroDia}
            onAgregarRecepcion={inicializarNuevaRecepcion}
          />

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {cargandoListadoRecepciones ? (
              [1, 2, 3].map((n) => (
                <div key={n} className="h-40 rounded-2xl bg-slate-200 animate-pulse" />
              ))
            ) : recepcionesFiltradas.length > 0 ? (
              recepcionesFiltradas.map((r) => (
                <RecepcionCard
                  key={r.idRecepcion}
                  recepcionInfo={r}
                  onSelect={cargarRecepcion}
                />
              ))
            ) : (
              <div className="text-xs font-medium text-slate-400 col-span-1 md:col-span-3 p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                No se encontraron recepciones que coincidan con los filtros aplicados.
              </div>
            )}
          </div>
        </div>
      ) : (
        // --- VISTA DE FORMULARIO ---
        <div className="flex flex-col gap-5">
          {cargandoRecepcion ? (
            <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800" role="status" aria-live="polite">
              Cargando los datos completos de la recepción… No edites ni guardes hasta que termine.
            </div>
          ) : (
          <>
          {recepcionActual && (
            <div className="flex items-center justify-between rounded-2xl border border-slate-100 bg-white shadow-sm px-4 py-2.5">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                {esEdicionAtada
                  ? "Edición de recepción vinculada · campos de referencia bloqueados"
                  : `Editando recepción ${recepcionActual.codigo}`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={abrirHistorial}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer border-none"
                >
                  <History size={14} /> Ver trazabilidad
                </button>
                {puedeRegistrar && (
                <button
                  onClick={() => {
                    setMotivoRetiro("");
                    setObservacionesRetiro("");
                    setErrorRetiro("");
                    setRetiro({ tipo: "recepcion" });
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer border-none"
                >
                  <Ban size={14} /> Desactivar recepción
                </button>
                )}
              </div>
            </div>
          )}

          <DatosGeneralesSection
             isNew={selectedRecepcionId === "NUEVA"}
            bloqueado={esEdicionAtada}
            nombreRecibeBloqueado
            solicitante={formulario.solicitante}
            idCliente={formulario.idCliente}
            nombreQuienEntrega={formulario.nombreQuienEntrega}
            cotizacionCodigo={formulario.cotizacionCodigo}
            ordenTrabajoCodigo={formulario.ordenTrabajoCodigo}
            sitioCalibracion={formulario.sitioCalibracion}
            fechaRecepcion={formulario.fechaRecepcion}
            fechaSalida={formulario.fechaSalida}
            nombreQuienRecibe={formulario.nombreQuienRecibe || nombreUsuarioSesion}
            nombreQuienEmpaca={formulario.nombreQuienEmpaca}
            solicitantes={solicitantes}
            cargandoSolicitantes={cargandoSolicitantes}
            onSeleccionarSolicitante={seleccionarSolicitante}
            onUpdateGeneral={handleUpdateGeneral}
          />

          <TablaInstrumentos
            instrumentos={formulario.instrumentos}
            tarifasDisponibles={tarifasDisponibles}
            tecnicosInstrumentos={tecnicosInstrumentos}
            onFilaChange={handleFilaChange}
            onAgregarFila={agregarFilaInstrumento}
            onEliminarFila={eliminarFilaInstrumento}
            onReactivarFila={reactivarFilaInstrumento}
          />

          <InspeccionYFirmasSection
            accesorios={formulario.accesorios}
            pruebasCompletas={formulario.pruebasCompletas}
            observacionesPruebas={formulario.observacionesPruebas}
            nombreQuienCalibra={nombresTecnicosAsignados}
            nombreQuienRecibeServicio={formulario.nombreQuienRecibeServicio}
            onUpdateGeneral={handleUpdateGeneral}
          />

          <FormFooterActions
            actaGuardada={actaGuardada}
            onGenerarActa={handleGenerarActa}
            guardando={guardando}
          />
          </>
          )}
        </div>
      )}

      {historialAbierto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white shadow-xl border border-slate-100 max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
                <History size={16} /> Trazabilidad de cambios
              </div>
              <button
                onClick={() => setHistorialAbierto(false)}
                className="text-slate-400 hover:text-slate-700 border-none bg-transparent cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="overflow-y-auto p-5">
              {cargandoHistorial ? (
                <div className="text-xs text-slate-400">Cargando historial...</div>
              ) : historialItems.length === 0 ? (
                <div className="text-xs text-slate-400">Sin cambios registrados.</div>
              ) : (
                <ul className="flex flex-col gap-3">
                  {historialItems.map((h) => (
                    <li key={h.id} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-[#5680F9]">{h.numeroVersion}</span>
                        <span className="text-[10px] text-slate-400">
                          {new Date(h.fechaCambio).toLocaleString("es-CO")}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 mt-1">{h.descripcion}</p>
                      {h.observaciones && (
                        <p className="text-[11px] text-slate-500 mt-1">Obs: {h.observaciones}</p>
                      )}
                      <p className="text-[10px] text-slate-400 mt-1">Aprobó: {h.aprobo}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {retiro && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="retiro-recepcion-titulo"
            onSubmit={(event) => {
              event.preventDefault();
              void confirmarRetiro();
            }}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-white shadow-xl border border-slate-100 p-6"
          >
            <h2 id="retiro-recepcion-titulo" className="text-sm font-bold text-slate-700 mb-2">
              {retiro.tipo === "instrumento" ? "Marcar instrumento como no calibrable" : `Desactivar recepción ${recepcionActual?.codigo ?? ""}`}
            </h2>
            {retiro.tipo === "instrumento" && (
              <p className="text-xs text-slate-600 mb-4">
                <strong>{retiro.nombre}</strong>{retiro.identificador ? ` · ${retiro.identificador}` : ""}
                <br />
                Esta decisión lo retira del alcance operativo vigente; no borra el registro ni los valores observados del IBC. Se excluirá de la calibración y del valor de la cotización. El motivo quedará en la trazabilidad y la unidad dejará de aparecer entre las unidades activas de esta recepción.
              </p>
            )}
            <label htmlFor="motivo-retiro" className="block mb-1 text-xs font-bold text-slate-700">
              Motivo técnico para retirarlo como no calibrable
            </label>
            <textarea
              id="motivo-retiro"
              value={motivoRetiro}
              onChange={(event) => setMotivoRetiro(event.target.value)}
              rows={3}
              required
              disabled={isDeleting}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-rose-400 resize-none"
            />
            {retiro.tipo === "instrumento" && (
              <>
                <label htmlFor="observaciones-retiro" className="block mt-3 mb-1 text-xs font-bold text-slate-700">
                  Observaciones (opcional)
                </label>
                <textarea
                  id="observaciones-retiro"
                  value={observacionesRetiro}
                  onChange={(event) => setObservacionesRetiro(event.target.value)}
                  rows={2}
                  disabled={isDeleting}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-rose-400 resize-none"
                />
              </>
            )}
            {errorRetiro && <p role="alert" className="mt-2 text-xs text-rose-700">{errorRetiro}</p>}
            <div className="flex justify-end gap-2 mt-4">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setRetiro(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-500 text-xs font-bold hover:bg-slate-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isDeleting || !motivoRetiro.trim()}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-50"
              >
                {isDeleting ? "Guardando..." : retiro.tipo === "instrumento" ? "Confirmar inactivación" : "Confirmar desactivación"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default MainRenderers;
