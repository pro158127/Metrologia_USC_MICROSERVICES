'use client';

import { CampoMonetarioCOP } from "@/app/dashboard/components/CampoMonetarioCOP";
import { obtenerPrecioVigente } from "@/app/lib/vigencia-tarifa";
import React, { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { AlertTriangle, Plus, Search, Eye, Loader2, RotateCw } from "lucide-react";
import CatalogTableView from "./componentes/compoenete_cotizacion/tartifas";
import { AiAgentWidget } from "./componentes/AI_MODULE/AiAgentWidget";
import { ItemsTable, VersionModal } from "./componentes/compoenete_cotizacion/VersionModal";
import { useDbTable, useDbActions, useDbLoading } from "@/app/componets/tables_recharge";
import {
  crearCotizacion,
  actualizarCotizacion,
  cambiarEstadoCotizacion,
  obtenerEnviosCorreoCotizacion,
  reintentarEnvioCorreoCotizacion,
  reenviarEnvioCorreoDestinatarioActual,
  recuperarEnvioCorreoCotizacion,
  obtenerTrazabilidadComercialCotizacion,
  type EnvioCorreoCotizacion,
  
} from "@/app/action_module/cotizacion";

import { Estados } from "@/tipos/enums";
import type { ClienteModel, HistorialEstadoCotizacionModel } from "@/tipos/entidades";
import type {
  QuoteItem,
  TarifaOption,
  HistorialItem,
  ViewCotizacion,
  CotizacionVista,
  CotizacionDetalleVista,
  cambiospayload,
  HeaderBarProps,
  TimelineHistorialProps,
  QuotationListTableProps,
  QuotationDetailViewProps,
  CreateQuotationWizardProps,
} from "@/tipos/cotizacion";
import { transicionesValidas } from "@/tipos/cotizacion";
import { useSession } from "next-auth/react";
import { usePermissions } from "@/app/lib/permissions/usePermissions";
import { usePlantillasOperativas } from "@/app/lib/usePlantillasOperativas";
import { PlantillasIncompletasBanner } from "@/app/dashboard/components/PlantillasIncompletasBanner";
import { useModuleSplashReady } from "@/app/dashboard/components/PageLoadSplash";

// ==========================================
// Tipos y Estilos
// ==========================================

// Mapeo de colores para todos los estados del enum
function tieneRevisionRecepcion(cotizacion: CotizacionVista): boolean {
  const revision = cotizacion.historial_cambio.reduce<CotizacionVista["historial_cambio"][number] | undefined>((ultima, cambio) => {
    if (!cambio.descripcion.startsWith("Revisión pendiente desde Recepción · ") &&
        !cambio.descripcion.startsWith("Revisión de Recepción consolidada · ")) return ultima;
    return !ultima || Number(cambio.numeroVersion.slice(1)) > Number(ultima.numeroVersion.slice(1)) ? cambio : ultima;
  }, undefined);
  return revision?.descripcion.startsWith("Revisión pendiente desde Recepción · ") ?? false;
}

const estadoStyle: Record<string, { bg: string; color: string; border: string }> = {
  BORRADOR:       { bg: "#FFFBEB", color: "#D97706", border: "#FDE68A" },
  ENVIADA:        { bg: "#EFF6FF", color: "#2563EB", border: "#BFDBFE" },
  APROBADA:       { bg: "#F0FDF4", color: "#15803D", border: "#BBF7D0" },
  RECHAZADA:      { bg: "#FEF2F2", color: "#B91C1C", border: "#FECACA" },
  EN_SEGUIMIENTO: { bg: "#F1F5F9", color: "#475569", border: "#E2E8F0" },
};

const ToastNotification = ({ toast }: { toast: string }) => {
  if (!toast) return null;
  return (
    <div className="fixed top-4 right-4 z-50 px-4 py-3 rounded-xl bg-slate-900 text-white text-xs font-bold shadow-lg border border-slate-800">
      {toast}
    </div>
  );
};

const HeaderBar = ({
  view,
  setView,
  setStep,
  onNewQuote,
  plantillasCompletas = true,
}: HeaderBarProps) => {
  const { can } = usePermissions();
  const puedeGestionarTarifas = can("cotizaciones", "gestionar_catalogo_tarifas");
  const puedeCrearEditar = can("cotizaciones", "crear_editar");
  return (
    <div className="flex items-center justify-between mb-6">
      <div className="flex items-center gap-3">
        {view !== "list" && (
          <button
            onClick={() => { setView("list"); setStep(1); }}
            className="flex items-center gap-1 text-xs font-bold text-[#5680F9] bg-transparent border-none cursor-pointer hover:text-[#4069E2] transition-colors"
          >
            ← Cotizaciones
          </button>
        )}
        <h1 className="text-xl font-bold text-slate-800 border-l-[3.5px] border-[#5680F9] pl-3">
          {view === "list" ? "Cotizaciones" : view === "create" ? "Nueva cotización" : "Catálogo de Tarifas"}
        </h1>
      </div>
      {view === "list" && (
        <div className="flex gap-2">
          {puedeGestionarTarifas && (
            <button
              onClick={() => setView("catalog")}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 text-slate-500 bg-white text-xs font-bold cursor-pointer hover:bg-slate-50 transition-colors"
            >
              Catálogo de tarifas
            </button>
          )}
          {puedeCrearEditar && (
            <button
              onClick={onNewQuote || (() => setView("create"))}
              disabled={!plantillasCompletas}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#5680F9] text-white text-xs font-bold border-none cursor-pointer hover:bg-[#4069E2] transition-colors shadow-[0_2px_8px_rgba(86,128,249,0.25)] disabled:bg-slate-300 disabled:cursor-not-allowed"
            >
              <Plus size={15} /> Nueva cotización
            </button>
          )}
        </div>
      )}
    </div>
  );
};

// Secuencia fija del flujo de estados (puedes personalizarla)
const FLUJO_ESTADOS = [
  "BORRADOR",
  "ENVIADA",
  "APROBADA",
  "EN_SEGUIMIENTO",
];

export const TimelineHistorial: React.FC<TimelineHistorialProps> = ({
  items,
  loading = false,
  estadoActual,
 
}) => {
  // Determinar el índice del estado actual (último estado del historial o el pasado por prop)
  const ultimoEstado =
    estadoActual || (items.length > 0 ? items[items.length - 1].estadoNuevo : null);
  const indiceActual = ultimoEstado
    ? FLUJO_ESTADOS.indexOf(ultimoEstado)
    : -1;

  // 1. Estado de carga (skeleton horizontal)
  if (loading) {
    return (
      <div className="w-full animate-pulse">
        <div className="flex items-center justify-between">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="flex flex-col items-center flex-1">
              <div className="w-8 h-8 rounded-full bg-slate-200 mb-2" />
              <div className="h-3 w-16 rounded bg-slate-200" />
            </div>
          ))}
        </div>
        <div className="relative mt-2">
          <div className="absolute top-4 left-0 right-0 h-1 bg-slate-100 rounded" />
        </div>
      </div>
    );
  }

  // 2. Sin datos
  if (!items || items.length === 0) {
    return (
      <div className="text-xs text-slate-400 italic py-4 text-center">
        Sin historial de cambios registrado.
      </div>
    );
  }

  // 3. Barra de progreso real
  return (
    <div className="w-full py-4">
      {/* Contenedor de los pasos */}
      <div className="flex items-center justify-between relative">
        {/* Línea de fondo (inactiva) */}
        <div className="absolute top-4 left-0 right-0 h-1 bg-slate-200 rounded" />

        {/* Línea de progreso (activa) */}
        <div
          className="absolute top-4 left-0 h-1 bg-[#5680F9] rounded transition-all duration-500"
          style={{
            width: `${indiceActual >= 0 ? (indiceActual / (FLUJO_ESTADOS.length - 1)) * 100 : 0}%`,
          }}
        />

        {/* Pasos */}
        {FLUJO_ESTADOS.map((estado, idx) => {
          // Buscar si hay un registro en el historial para este estado
          const registro = items.find((item) => item.estadoNuevo === estado);
          const completado = idx <= indiceActual;
          const esActual = idx === indiceActual;

          return (
            <div
              key={estado}
              className="flex flex-col items-center relative z-10"
              style={{ flex: 1 }}
            >
              {/* Círculo */}
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-colors duration-300 ${
                  completado
                    ? "bg-[#5680F9] border-[#5680F9] text-white shadow-sm"
                    : "bg-white border-slate-200 text-slate-400"
                } ${esActual ? "ring-2 ring-[#5680F9]/20" : ""}`}
              >
                {completado ? "✓" : idx + 1}
              </div>

              {/* Etiqueta del estado */}
              <span
                className={`mt-2 text-[10px] font-bold uppercase tracking-wider text-center ${
                  completado ? "text-[#5680F9]" : "text-slate-400"
                }`}
              >
                {estado.replace(/_/g, " ")}
              </span>

              {/* Información del cambio (si existe en el historial) */}
              {registro && (
                <div className="mt-1 text-[9px] text-slate-500 text-center leading-tight">
                  <div className="font-medium truncate max-w-[80px]">
                    {registro.usuario?.nombreCompleto}
                  </div>
                  <div className="tabular-nums">
                    {new Date(registro.createdAt).toLocaleDateString("es-CO", {
                      day: "2-digit",
                      month: "short",
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};



// ==========================================
// Tabla de cotizaciones con edición inline de estados
// ==========================================

const QuotationListTable = ({
  filtered,
  setSelectedQuotation,
  formatCurrency,
  onEstadoChange,
  updatingId,
}: QuotationListTableProps) => {
  const { can } = usePermissions();
  return (
    <div className="rounded-2xl border border-slate-100 bg-white shadow-[0_4px_20px_-4px_rgba(15,23,42,0.04)] overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="bg-slate-50 border-b border-slate-100">
            {["N° Cotización", "Cliente", "Valor total", "Estado", "Fecha", "Acciones"].map((h) => (
              <th key={h} className="px-4 py-3.5 text-slate-400 font-bold uppercase tracking-wider text-[10px]">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filtered.map((c) => {
            const posiblesTransiciones = (transicionesValidas[c.estado] || []).filter((estado) =>
              estado === Estados.ENVIADA ? can("cotizaciones", "enviar_al_cliente")
                : estado === Estados.EN_SEGUIMIENTO ? can("cotizaciones", "crear_editar")
                  : can("cotizaciones", "aprobar_rechazar"),
            );
            return (
              <tr key={c.idCotizacion} className="border-b border-slate-200 hover:bg-slate-50 transition-colors group">
                <td className="py-3 px-4 font-mono font-bold text-slate-700">
                  {c.codigo}
                  {tieneRevisionRecepcion(c) && (
                    <button
                      type="button"
                      className="ml-2 inline-flex rounded p-1 text-amber-700 hover:bg-amber-100"
                      onClick={() => setSelectedQuotation(c)}
                      title="Revisar cambios de Recepción"
                      aria-label="Revisar cambios de Recepción"
                    >
                      <AlertTriangle size={14} aria-hidden="true" />
                    </button>
                  )}
                </td>
                <td className="py-3 px-4 text-slate-600 font-medium">{c.cliente?.razonSocial || "N/A"}</td>
                <td className="py-3 px-4 font-mono font-bold text-slate-700">{formatCurrency(c.montoTotal)}</td>
                <td className="py-3 px-4">
                  {posiblesTransiciones.length > 0 ? (
                    <select
                      value={c.estado}
                      onChange={(e) => onEstadoChange(c.idCotizacion, e.target.value as Estados, c.codigo)}
                      disabled={updatingId === c.idCotizacion}
                      className="px-2 py-1 rounded-full text-[10px] font-bold border bg-transparent focus:outline-none focus:ring-1 focus:ring-[#5680F9] disabled:opacity-60"
                      style={{
                        backgroundColor: estadoStyle[c.estado]?.bg || "#f1f5f9",
                        color: estadoStyle[c.estado]?.color || "#64748b",
                        borderColor: estadoStyle[c.estado]?.border || "#e2e8f0",
                      }}
                    >
                      <option value={c.estado}>{c.estado}</option>
                      {posiblesTransiciones.map((est) => (
                        <option key={est} value={est} style={{ backgroundColor: "white", color: "black" }}>
                          {est}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span
                      className="px-2 py-1 rounded-full text-[10px] font-bold border"
                      style={{
                        backgroundColor: estadoStyle[c.estado]?.bg || "#f1f5f9",
                        color: estadoStyle[c.estado]?.color || "#64748b",
                        borderColor: estadoStyle[c.estado]?.border || "#e2e8f0",
                      }}
                    >
                      {c.estado}
                    </span>
                  )}
                </td>
                <td className="py-3 px-4 text-slate-500">
                  {new Date(c.createdAt).toLocaleDateString("es-CO")}
                  {c.fechaVencimiento && c.estado === Estados.ENVIADA && (
                    <div className="text-xs">Vence el {new Date(c.fechaVencimiento).toLocaleDateString("es-CO", { timeZone: "America/Bogota" })}</div>
                  )}
                </td>
                <td className="py-3 px-4">
                  <button
                    onClick={() => setSelectedQuotation(c)}
                    className="p-1.5 text-slate-400 hover:text-[#5680F9] hover:bg-blue-50 rounded-lg transition-colors"
                  >
                    <Eye size={14} />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
// ==========================================
// Detalle de cotización
// ==========================================
const QuotationDetailView = ({
  selectedQuotation,
  openVersionModal,
  setSelectedQuotation,
  historialitems,
  formatCurrency,
  loadingHistorial,
  onopentable,
  enviosCorreo,
  cargandoEnviosCorreo,
  onReintentarCorreo,
  onReenviarDestinatario,
  onRecuperarCorreo,
  recuperandoCorreo,
}: QuotationDetailViewProps) => {
  const historial: HistorialItem[] = historialitems || [];
  const { can } = usePermissions();
  const puedeVersionar = can("cotizaciones", "crear_version_corregida");
  const puedeReintentarCorreo = can("cotizaciones", "crear_editar");
  const puedeRecuperarCorreo = can("cotizaciones", "enviar_al_cliente");
  const puedeReenviarCorreoDestinatario = (modulo: string) => {
    if (modulo === "cotizaciones") return can("cotizaciones", "enviar_al_cliente");
    if (modulo === "ordenes_trabajo") return can("ordenes_de_trabajo", "crear_editar");
    if (modulo === "entrega_y_envio") return can("entrega_y_envio", "enviar_certificados_lotes");
    return false;
  };

  return (
    <div className="rounded-2xl border border-slate-100 bg-white shadow-[0_4px_20px_-4px_rgba(15,23,42,0.04)] p-6 mt-6 animate-in slide-in-from-bottom-2 duration-200">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-base font-bold text-slate-800">Visualizando Cotización {selectedQuotation.codigo}</div>
          <div className="text-xs text-slate-500 font-medium">Información sincronizada con PostgreSQL</div>
        </div>
        <div className="flex flex-wrap gap-2">
                 <button type="button" onClick={onopentable} className="rounded-xl bg-[#5680F9] px-3 py-2 text-xs font-bold text-white hover:bg-[#4069E2] transition-colors shadow-sm shadow-[#5680F9]/10">
            Mostrar cambios
          </button>
          {puedeVersionar && (
            <button type="button" onClick={openVersionModal} className="rounded-xl bg-[#5680F9] px-3 py-2 text-xs font-bold text-white hover:bg-[#4069E2] transition-colors shadow-sm shadow-[#5680F9]/10">
              Generar nueva versión
            </button>
          )}
          <button type="button" onClick={() => setSelectedQuotation(null)} className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 transition-colors">
            Cerrar visualización
          </button>
        </div>
      </div>

      {tieneRevisionRecepcion(selectedQuotation) && (
        <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <AlertTriangle size={16} className="shrink-0" aria-hidden="true" />
          <div>
            <p>Recepción cambió los instrumentos. Revisa las cantidades y confirma el sitio de calibración de cada línea antes de consolidar.</p>
            {puedeVersionar && (
              <button type="button" onClick={openVersionModal} className="mt-2 font-bold underline">
                Revisar y generar versión
              </button>
            )}
          </div>
        </div>
      )}

      {selectedQuotation.estado === "APROBADA" && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          Esta cotización ya fue aprobada por el cliente. Se puede corregir antes de iniciar la calibración; los cambios generan una nueva versión de la cotización y, si se modifican sus detalles, de las OT y recepciones. No se solicita otra aprobación al cliente.
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.4fr_0.8fr] mt-6">
        <div className="rounded-2xl border border-slate-100 bg-slate-50/50 p-4 flex flex-col gap-3">
          <div className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Estructura Comercial</div>
          <div className="grid gap-2 text-xs text-slate-700">
            <div className="flex justify-between"><span className="text-slate-400 font-medium">Razón Social / Cliente</span><span className="font-semibold">{selectedQuotation.cliente?.razonSocial || "N/A"}</span></div>
            <div className="flex justify-between"><span className="text-slate-400 font-medium">Liquidación total</span><span className="font-bold text-[#5680F9] font-mono">{formatCurrency(selectedQuotation.montoTotal)}</span></div>
            <div className="flex justify-between"><span className="text-slate-400 font-medium">Descuento</span><span className="font-semibold font-mono">{selectedQuotation.descuento}%</span></div>
            <div className="flex justify-between"><span className="text-slate-400 font-medium">Viáticos</span><span className="font-semibold font-mono">{formatCurrency(selectedQuotation.viaticos)}</span></div>
            {selectedQuotation.motivoRechazo && (
              <div className="flex justify-between gap-4">
                <span className="text-slate-400 font-medium">Motivo de rechazo</span>
                <span className="font-semibold text-rose-600 text-right">{selectedQuotation.motivoRechazo}</span>
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-100 bg-slate-50/50 p-4">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">Detalle de Ítems</div>
          <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
            {selectedQuotation.detalles?.map((det) => (
              <div key={det.idDetalle} className="p-2 bg-white rounded-lg border border-slate-200 text-xs flex justify-between gap-3">
                <div className="min-w-0">
                  <div>{det.equipoDescripcion} ({det.magnitud})</div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {det.sitio === "CLIENTE" ? "Instalaciones del cliente" : det.sitio === "INTERNO_USC" ? "Interno USC" : "Laboratorio permanente"}
                    {" · "}{det.tipoServicio}
                  </div>
                  <div className="text-[11px] text-slate-500">{det.cantidad} × {formatCurrency(det.valorUnitario)}</div>
                </div>
                <span className="shrink-0 font-mono font-bold">{formatCurrency(det.valorTotal)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Sección de historial de estados */}
      <div className="mt-6 border-t border-slate-100 pt-4">
        <div className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Envíos por correo</div>
        <p className="text-xs text-slate-500 mb-3">Si un correo falla, la aprobación y los documentos existentes se conservan. El reintento adjunta el PDF de la última edición ya publicada; si todavía se está generando, espera y vuelve a intentarlo.</p>
        {cargandoEnviosCorreo ? (
          <div className="text-xs text-slate-400">Consultando envíos...</div>
        ) : enviosCorreo.length === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-amber-100 bg-amber-50 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs text-amber-800">
              Aún no hay envíos asociados. Si ya fue enviada, recupera el intento aquí. Si el correo del cliente está mal, corrígelo primero en el módulo Clientes y luego vuelve a esta cotización.
            </div>
            {selectedQuotation.estado === Estados.ENVIADA && puedeRecuperarCorreo && (
              <div className="flex w-full sm:w-auto">
                <button type="button" disabled={recuperandoCorreo} onClick={() => void onRecuperarCorreo()}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white hover:bg-amber-700 disabled:cursor-wait disabled:opacity-60">
                  {recuperandoCorreo ? <Loader2 size={14} className="animate-spin" /> : <RotateCw size={14} />}
                  {recuperandoCorreo ? "Recuperando envío…" : "Recuperar envío"}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {enviosCorreo.map((envio) => (
              <div key={envio.id} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-700">{envio.tipo} · {envio.asunto}</div>
                  <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${envio.estado === "ENVIADO" ? "bg-emerald-50 text-emerald-700" : envio.estado === "FALLIDO" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"}`}>
                    {envio.estado.replaceAll("_", " ")}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-500">Destinatario: {envio.destinatario} · Intentos: {envio.intentos}</div>
                {envio.estado === "ENVIADO" && envio.puedeReenviarDestinatario && envio.destinatarioActual && (
                  <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <div className="text-xs text-amber-900">
                      El servidor aceptó el correo para {envio.destinatario}, pero la plataforma no puede confirmar que la persona lo recibió. El correo guardado ahora es {envio.destinatarioActual}.
                    </div>
                    {puedeReenviarCorreoDestinatario(envio.modulo) && (
                      <button
                        type="button"
                        onClick={() => onReenviarDestinatario(envio)}
                        className="mt-2 inline-flex items-center gap-2 rounded-lg bg-amber-700 px-3 py-2 text-xs font-bold text-white hover:bg-amber-800"
                      >
                        <RotateCw size={13} /> Reenviar al correo actualizado
                      </button>
                    )}
                  </div>
                )}
                {envio.estado === "FALLIDO" && (
                  <div className="mt-3 rounded-lg border border-rose-100 bg-rose-50 p-3">
                    <div className="text-xs font-semibold text-rose-800">
                      {envio.ultimoError && /direcci[oó]n.*inv[aá]lida|correo.*destinatario|destinatario.*inv[aá]lido/i.test(envio.ultimoError)
                        ? "No se pudo enviar al correo del cliente. Corrija la dirección en Clientes y vuelva aquí para reintentar."
                        : envio.ultimoError && /falta el archivo|no hay un (pdf|excel)|documento asociado/i.test(envio.ultimoError)
                          ? "No se encontró el documento requerido para el envío. Revise o genere el documento en este módulo y luego reintente."
                          : "No se pudo completar el envío. Revise el motivo indicado y corrija el dato en su módulo de origen; luego vuelva aquí para reintentar."}
                    </div>
                    {envio.ultimoError && <div className="mt-1 break-words text-[11px] text-rose-700">Motivo: {envio.ultimoError}</div>}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {puedeReintentarCorreo && (
                        <button
                          type="button"
                          onClick={() => onReintentarCorreo(envio.id)}
                          className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-700"
                        >
                          Reintentar envío
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sección de historial de estados */}
      <div className="mt-6 border-t border-slate-100 pt-4">
        <div className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Pipeline de cotizacion</div>
        <TimelineHistorial items={historial}loading={loadingHistorial} />
      </div>
    </div>
  );
};
// ==========================================
// Wizard de creación
// ==========================================
const CreateQuotationWizard = ({
  step,
  setStep,
  items,
  agregarFila,
  eliminarFila,
  manejarCambioFila,
  descuento,
  setDescuento,
  viaticos,
  setViaticos,
  calculateTotal,
  formatCurrency,
  setView,
  guardarCotizacion,
  isSaving,
  idClienteSeleccionado,
  setIdClienteSeleccionado,
  tarifasOptions,
  getMagnitudesByTipo,
  getInstrumentosByMagnitudAndTipo,
}: CreateQuotationWizardProps) => {
  const clientes = useDbTable("clientes");
  const { can } = usePermissions();
  const puedeCrearEditar = can("cotizaciones", "crear_editar");
  const puedeEnviar = can("cotizaciones", "enviar_al_cliente");
  const [search, setSearch] = useState<string>("");

  const filteredClientes: ClienteModel[] = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    if (!normalizedSearch) return clientes || [];
    return (clientes || []).filter((c) =>
      (c.razonSocial?.toLowerCase() || "").includes(normalizedSearch) ||
      (c.nitCedula || "").includes(normalizedSearch)
    );
  }, [search, clientes]);

  return (
    <div className="rounded-2xl border border-slate-100 bg-white shadow-[0_4px_20px_-4px_rgba(15,23,42,0.04)] overflow-hidden animate-in fade-in duration-150">
      <div className="flex px-6 py-5 border-b border-slate-100 bg-slate-50/30 overflow-x-auto">
        {[1, 2].map((s) => (
          <div key={s} className="flex items-center gap-2 mr-6 last:mr-0 flex-shrink-0">
            <div className={`flex items-center justify-center w-7 h-7 rounded-full text-xs font-bold ${step >= s ? "bg-[#5680F9] text-white shadow-[0_2px_6px_rgba(86,128,249,0.3)]" : "bg-slate-200 text-slate-400"}`}>
              {s}
            </div>
            <span className={`text-xs font-bold uppercase tracking-wider ${step >= s ? "text-slate-700" : "text-slate-400"}`}>
              {["Cliente", "Formulario"][s - 1]}
            </span>
            {s < 2 && <div className="mx-2 h-[1px] bg-slate-200 w-8" />}
          </div>
        ))}
      </div>

      <div className="p-6">
        {step === 1 && (
          <div>
            <label className="block text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Seleccionar cliente *</label>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por razón social o NIT..."
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-medium placeholder:text-slate-400 outline-none focus:border-[#5680F9] focus:ring-2 focus:ring-[#5680F9]/10 mb-3"
            />
            <div className="p-2 bg-slate-50 border border-slate-100 rounded-xl max-h-48 overflow-y-auto space-y-1">
              {filteredClientes.length === 0 ? (
                <div className="py-2 px-3 text-slate-400 text-xs">No se encontraron clientes</div>
              ) : (
                filteredClientes.map((c: ClienteModel) => (
                  <div
                    key={c.idCliente}
                    onClick={() => setIdClienteSeleccionado(c.idCliente)}
                    className={`py-2.5 px-3 rounded-lg cursor-pointer transition-colors text-xs font-medium ${
                      idClienteSeleccionado === c.idCliente ? "bg-blue-100 text-[#5680F9] font-bold" : "text-slate-600 hover:bg-blue-50/50"
                    }`}
                  >
                    {c.razonSocial} — {c.nitCedula}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="flex flex-col gap-6 w-full max-w-6.5xl mx-auto p-2">
            <button onClick={() => agregarFila("create")} className="w-36 h-10 self-end bg-white text-slate-800 border border-slate-200 rounded-xl hover:bg-slate-50 shadow-sm font-bold text-xs transition-all">
              Agregar items
            </button>

            <ItemsTable
              itemsList={items}
              target="create"
              manejarCambioFila={manejarCambioFila}
              eliminarFila={eliminarFila}
              tarifasOptions={tarifasOptions}
              getMagnitudesByTipo={getMagnitudesByTipo}
              getInstrumentosByMagnitudAndTipo={getInstrumentosByMagnitudAndTipo}
            />

            <div className="w-full max-w-md self-end bg-slate-50 border border-slate-100 rounded-2xl p-5 mt-2">
              <h3 className="text-sm font-bold text-slate-800 mb-4 pb-2 border-b border-slate-200/60">Resumen de liquidación</h3>
              <div className="space-y-3 text-xs text-slate-600 mb-4">
                <div className="flex justify-between items-center"><span className="font-medium text-slate-500">Total ítems:</span><span className="font-bold text-slate-700 font-mono">{items.length}</span></div>
                <div className="flex justify-between items-center gap-4 py-1">
                  <span className="font-medium text-slate-500">Descuento comercial:</span>
                  <select value={descuento} onChange={(e) => setDescuento(Number(e.target.value))} className="p-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-700 outline-none">
                    <option value={0}>0 %</option>
                    <option value={10}>10 %</option>
                    <option value={15}>15 %</option>
                    <option value={20}>20 %</option>
                  </select>
                </div>
                <div className="flex justify-between items-center gap-4 py-1">
                  <span className="font-medium text-slate-500">Viáticos de campo:</span>
                  <CampoMonetarioCOP etiqueta="Viáticos de campo" value={viaticos} onChange={setViaticos} className="w-36 sm:w-44" />
                </div>
              </div>
              <div className="pt-3 border-t border-slate-200 flex justify-between items-center">
                <span className="text-xs font-bold text-slate-800">Valor total:</span>
                <span className="text-base font-black text-[#5680F9] font-mono">{formatCurrency(calculateTotal(items, descuento, viaticos))}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="flex justify-end gap-3 px-6 py-4 border-t border-slate-100 bg-slate-50/30">
        {step > 1 && (
          <button onClick={() => setStep((s) => s - 1)} disabled={isSaving} className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-500 bg-white text-xs font-bold hover:bg-slate-50 transition-colors">
            Anterior
          </button>
        )}
        <button onClick={() => setView("list")} disabled={isSaving} className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-500 bg-white text-xs font-bold hover:bg-slate-50 transition-colors">
          Cancelar
        </button>
        {step <= 1 ? (
          <button onClick={() => setStep((s) => s + 1)} disabled={!idClienteSeleccionado} className="px-5 py-2.5 rounded-xl bg-[#5680F9] text-white text-xs font-bold border-none hover:bg-[#4069E2] shadow-[0_2px_8px_rgba(86,128,249,0.25)] disabled:opacity-50">
            Siguiente
          </button>
        ) : (
   <div className="flex gap-3">
  {puedeCrearEditar && (
  <button
    onClick={() => guardarCotizacion(Estados.BORRADOR)}
    disabled={isSaving || items.length === 0}
    className="px-5 py-2.5 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold border-none hover:bg-slate-300 transition-colors disabled:opacity-50"
  >
    {isSaving ? "Guardando..." : "Guardar como borrador"}
  </button>
  )}
  {puedeEnviar && (
  <button
    onClick={() => guardarCotizacion(Estados.ENVIADA)}
    disabled={isSaving || items.length === 0}
    className="px-5 py-2.5 rounded-xl bg-emerald-500 text-white text-xs font-bold border-none hover:bg-emerald-600 shadow-[0_2px_8px_rgba(16,185,129,0.25)] disabled:opacity-50"
  >
    {isSaving ? "Enviando..." : "Enviar cotización"}
  </button>
  )}
</div>
        )}
      </div>
    </div>
  );
};
import { ModalHistorialCambiosProps } from "@/tipos/cotizacion";
export const ModalHistorialCambios: React.FC<ModalHistorialCambiosProps> = ({
  isOpen,
  onClose,
  codigo_cotizacion,
  historial,
  eventosComerciales = [],
  isLoading = false,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="w-full max-w-5xl rounded-2xl bg-white p-6 shadow-xl border border-slate-100 flex flex-col max-h-[85vh]">
        
        {/* Cabecera del Modal */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-800">
              Historial de Cambios e Inmutabilidad
            </h3>
            <p className="text-xs text-slate-500 font-mono mt-0.5">
              Cotización : #{codigo_cotizacion}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Cuerpo / Tabla Inmutable */}
        <div className="overflow-x-auto flex-1 rounded-xl border border-slate-200">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-3 px-3">Versión</th>
                <th className="py-3 px-3">Fecha</th>
                <th className="py-3 px-3">Descripción</th>
                <th className="py-3 px-3">Aprobó</th>
                <th className="py-3 px-3">Observaciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400 font-mono text-xs">
                    Cargando trazabilidad del historial...
                  </td>
                </tr>
              ) : historial.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400 font-mono text-xs">
                    No hay registros de cambios asociados a esta cotización.
                  </td>
                </tr>
              ) : (
                historial.map((registro) => (
                  <tr key={registro.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="py-2.5 px-3 font-mono font-medium text-slate-700">
                      v{registro.numeroVersion}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                      {new Date(registro.fechaCambio).toLocaleDateString("es-CO", {
                        year: "numeric",
                        month: "short",
                        day: "2-digit",
                      })}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 max-w-xs truncate">
                      {registro.descripcion}
                    </td>
                  
                    <td className="py-2.5 px-3 font-medium text-slate-700 whitespace-nowrap">
                      {registro.aprobo}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 text-xs italic max-w-xs truncate">
                      {registro.observaciones || "N/A"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <section className="mt-4 rounded-xl border border-slate-200 p-3">
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">Trazabilidad comercial y eventos automáticos</h4>
          {eventosComerciales.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">No hay gestiones ni eventos registrados.</p>
          ) : (
            <ul className="mt-2 max-h-40 space-y-2 overflow-y-auto">
              {eventosComerciales.map((evento) => (
                <li key={evento.id} className="rounded-lg bg-slate-50 px-3 py-2 text-xs">
                  <div className="flex flex-wrap justify-between gap-2 text-slate-500">
                    <span className="font-semibold">{evento.tipo} · {evento.origen === "SISTEMA" ? "Automático" : "Manual"}</span>
                    <time>{new Date(evento.fecha).toLocaleString("es-CO")}</time>
                  </div>
                  <p className="mt-1 text-slate-700">{evento.descripcion}</p>
                  {evento.resultado && <p className="mt-1 text-slate-500">Resultado: {evento.resultado}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Pie del Modal */}
        <div className="flex justify-between items-center border-t border-slate-100 pt-4 mt-4">
          <span className="text-xs text-slate-400 font-mono">
            Registros inmutables auditados por el sistema
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium rounded-xl text-sm transition-colors"
          >
            Cerrar
          </button>
        </div>

      </div>
    </div>
  );
};
// ==========================================
// COMPONENTE PRINCIPAL
// ==========================================

export default function Cotizaciones() {

  const cotizaciones = useDbTable("cotizaciones");
  const cotizacionesStore = useMemo<CotizacionVista[]>(() => cotizaciones.map((cotizacion) => ({
    ...cotizacion,
    montoTotal: Number(cotizacion.montoTotal ?? 0),
    descuento: Number(cotizacion.descuento ?? 0),
    viaticos: Number(cotizacion.viaticos ?? 0),
    detalles: (cotizacion.detalles ?? []).map((detalle) => ({
      ...detalle,
      valorUnitario: Number(detalle.valorUnitario ?? 0),
      valorTotal: Number(detalle.valorTotal ?? 0),
    })),
    historialEstados: cotizacion.historialEstados ?? [],
    historial_cambio: cotizacion.Historiacambios ?? [],
    seguimientosComerciales: cotizacion.seguimientosComerciales ?? [],
  })), [cotizaciones]);
  const usuarios = useDbTable("usuarios");
  const tarifasStore = useDbTable("tarifas");
  const loadingCotizaciones = useDbLoading("cotizaciones");
  const loadingTarifas = useDbLoading("tarifas");
  const loadingClientes = useDbLoading("clientes");
  const loadingUsuarios = useDbLoading("usuarios");
  const { loadTable } = useDbActions();

  const [view, setView] = useState<ViewCotizacion>("list");
  const [search, setSearch] = useState("");
  const [filterEstado, setFilterEstado] = useState<string>("Todos");
  const [step, setStep] = useState(1);
  const [isSaving, setIsSaving] = useState(false);
  const [idClienteSeleccionado, setIdClienteSeleccionado] = useState<number | null>(null);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [errorEstado, setErrorEstado] = useState<string | null>(null);
  const [items, setItems] = useState<QuoteItem[]>([]);
  const [descuento, setDescuento] = useState<number>(0);
  const [viaticos, setViaticos] = useState<number>(0);
  const [idCotizacionAbierta, setIdCotizacionAbierta] = useState<number | null>(null);
  const [historialAbierto, setHistorialAbierto] = useState(false);
  const [eventosComerciales, setEventosComerciales] = useState<CotizacionVista["seguimientosComerciales"]>([]);
  const [cargandoEventosComerciales, setCargandoEventosComerciales] = useState(false);
  const selectedQuotation = cotizacionesStore.find((cotizacion) => cotizacion.idCotizacion === idCotizacionAbierta) ?? null;
  const selectedQuotationId = selectedQuotation?.idCotizacion;
  useEffect(() => {
    if (!historialAbierto || selectedQuotationId == null) return;
    let vigente = true;
    const timer = window.setTimeout(() => { if (vigente) setCargandoEventosComerciales(true); }, 0);
    obtenerTrazabilidadComercialCotizacion(selectedQuotationId)
      .then((eventos) => { if (vigente) setEventosComerciales(eventos); })
      .catch(() => { if (vigente) setEventosComerciales([]); })
      .finally(() => { if (vigente) setCargandoEventosComerciales(false); });
    return () => { vigente = false; window.clearTimeout(timer); };
  }, [historialAbierto, selectedQuotationId]);
  const idCotizacionCorreo = useRef<number | null>(null);
  const solicitudCorreo = useRef(0);
  const [codigoBorrador, setCodigoBorrador] = useState<string | null>(null);
  const [enviosCorreo, setEnviosCorreo] = useState<EnvioCorreoCotizacion[]>([]);
  const [recuperandoCorreo, setRecuperandoCorreo] = useState(false);
  const [cargandoEnviosCorreo, setCargandoEnviosCorreo] = useState(false);
  const [isVersionModalOpen, setIsVersionModalOpen] = useState(false);
  const [modalItems, setModalItems] = useState<QuoteItem[]>([]);
  const [modalDescuento, setModalDescuento] = useState<number>(0);
  const [modalViaticos, setModalViaticos] = useState<number>(0);
  const [toast, setToast] = useState("");
  const [rejectTargetId, setRejectTargetId] = useState<number | null>(null);
  const [rejectMotivo, setRejectMotivo] = useState("");
  const { estado: estadoPlantillas, cargando: cargandoPlantillas, todasCompletas: plantillasCompletas } = usePlantillasOperativas();
  useModuleSplashReady("cotizaciones", !loadingCotizaciones && !loadingTarifas && !loadingClientes && !loadingUsuarios && !cargandoPlantillas);
  // ==========================================
  // FUNCIONES DE CARGA DESDE EL SERVIDOR
  // ==========================================
  const formatCurrency = (value: number) =>
    value.toLocaleString("es-CO", { style: "currency", currency: "COP", minimumFractionDigits: 0, maximumFractionDigits: 2 });

  // ==========================================
  // FUNCIONES DE CARGA DESDE EL SERVIDOR
  // ==========================================
  const cargarCotizaciones = useCallback(() => loadTable("cotizaciones", true), [loadTable]);

  // Tarifas derivadas del store (sin estado local ni fallback mock)
  const tarifasOptions: TarifaOption[] = useMemo(() => {
    return (tarifasStore ?? []).flatMap((t) => {
      if (t.estado !== "ACTIVO") return [];
      const activo = obtenerPrecioVigente(t.historial ?? []);
      if (!activo) return [];
      return [{
        tipoServicio: t.tipoServicio || "ACREDITADO",
        magnitud: t.magnitud || "",
        instrumento: t.Instrumento || "Genérico",
        norma: t.Norma || "N/A",
        precio: Number(activo.precioU),
      }];
    });
  }, [tarifasStore]);

  // ==========================================
  // EFECTO INICIAL
  // ==========================================
  useEffect(() => {
    cargarCotizaciones();
    loadTable("tarifas");
    loadTable("clientes");
    loadTable("usuarios");

  }, [cargarCotizaciones, loadTable]);

  // ==========================================
  // FUNCIONES DE FILTRO PARA TARIFAS
  // ==========================================
  const getMagnitudesByTipo = useCallback((tipo: string): string[] => {
    const unique = new Set<string>();
    tarifasOptions.forEach((t) => {
      if (t.tipoServicio === tipo) unique.add(t.magnitud);
    });
    return Array.from(unique).filter(Boolean);
  }, [tarifasOptions]);

  const getInstrumentosByMagnitudAndTipo = useCallback((magnitud: string, tipo: string): TarifaOption[] => {
    return tarifasOptions.filter(
      (t) => t.magnitud === magnitud && t.tipoServicio === tipo
    );
  }, [tarifasOptions]);

  // ==========================================
  // MANEJADORES
  // ==========================================
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3000);
  }, []);

  const cargarEnviosCorreo = useCallback(async (idCotizacion: number, silencioso = false) => {
    const solicitud = ++solicitudCorreo.current;
    if (!silencioso) setCargandoEnviosCorreo(true);
    try {
      const response = await obtenerEnviosCorreoCotizacion(idCotizacion);
      if (solicitud === solicitudCorreo.current) {
        if (response.ok && Array.isArray(response.data)) setEnviosCorreo(response.data);
        else if (!silencioso) showToast(response.error ?? "No se pudo consultar el historial de correos.");
      }
    } catch {
      if (solicitud === solicitudCorreo.current && !silencioso) {
        showToast("No se pudo consultar el historial de correos.");
      }
    } finally {
      if (solicitud === solicitudCorreo.current) setCargandoEnviosCorreo(false);
    }
  }, [showToast]);

  const hayCorreosPendientes = enviosCorreo.some((envio) => ["PENDIENTE", "EN_PROCESO"].includes(envio.estado));
  useEffect(() => {
    if (idCotizacionAbierta === null || !hayCorreosPendientes) return;
    let activo = true;
    let timer: ReturnType<typeof setTimeout>;
    const consultar = async () => {
      await cargarEnviosCorreo(idCotizacionAbierta, true);
      if (activo) timer = setTimeout(consultar, 3000);
    };
    timer = setTimeout(consultar, 3000);
    return () => { activo = false; clearTimeout(timer); };
  }, [idCotizacionAbierta, hayCorreosPendientes, cargarEnviosCorreo]);

  const setSelectedQuotation = useCallback((cotizacion: CotizacionVista | null) => {
    const id = cotizacion?.idCotizacion ?? null;
    setHistorialAbierto(false);
    setIdCotizacionAbierta(id);
    if (id === idCotizacionCorreo.current) return;

    idCotizacionCorreo.current = id;
    solicitudCorreo.current += 1;
    setEnviosCorreo([]);
    if (id === null) setCargandoEnviosCorreo(false);
    else void cargarEnviosCorreo(id);
  }, [cargarEnviosCorreo]);

  const handleReintentarCorreo = useCallback(async (idEnvio: number) => {
    if (!selectedQuotation) return;
    const idCotizacion = selectedQuotation.idCotizacion;
    const response = await reintentarEnvioCorreoCotizacion(idCotizacion, idEnvio);
    if (!response.ok) {
      showToast(`❌ ${response.error ?? 'No se pudo reintentar el correo.'}`);
      return;
    }
    showToast(`📨 Reenvío programado a ${response.data?.destinatario}. La aprobación y los documentos se conservan.`);
    if (idCotizacionCorreo.current === idCotizacion) await cargarEnviosCorreo(idCotizacion);
  }, [selectedQuotation, showToast, cargarEnviosCorreo]);

  const handleReenviarDestinatario = useCallback(async (envio: EnvioCorreoCotizacion) => {
    if (!selectedQuotation || !envio.destinatarioActual) return;
    const destino = envio.destinatarioActual.trim();
    const acepto = window.confirm(
      `El correo anterior fue aceptado para ${envio.destinatario}. ¿Crear un nuevo envío a ${destino}? Se conservará el registro anterior y se reutilizarán los mismos documentos.`,
    );
    if (!acepto) return;
    const idCotizacion = selectedQuotation.idCotizacion;
    const response = await reenviarEnvioCorreoDestinatarioActual(idCotizacion, envio.id);
    if (!response.ok) {
      showToast(`❌ ${response.error ?? 'No se pudo reenviar al correo actualizado.'}`);
      return;
    }
    showToast(`📨 Reenvío separado programado a ${response.data?.destinatario}. El envío anterior queda en la trazabilidad.`);
    if (idCotizacionCorreo.current === idCotizacion) await cargarEnviosCorreo(idCotizacion);
  }, [selectedQuotation, showToast, cargarEnviosCorreo]);

  const handleRecuperarCorreo = useCallback(async () => {
    if (!selectedQuotation || recuperandoCorreo) return;
    const idCotizacion = selectedQuotation.idCotizacion;
    setRecuperandoCorreo(true);
    try {
      const respuesta = await recuperarEnvioCorreoCotizacion(idCotizacion);
      if (!respuesta.ok) {
        showToast(`❌ ${respuesta.error ?? "No se pudo recuperar el envío."}`);
        return;
      }
      showToast("📨 Recuperación iniciada. Se conservarán la cotización y sus documentos; consulta del resultado en curso.");
      for (let intento = 0; intento < 15; intento += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (idCotizacionCorreo.current !== idCotizacion) return;
        const estado = await obtenerEnviosCorreoCotizacion(idCotizacion);
        if (estado.ok && estado.data?.length) {
          setEnviosCorreo(estado.data);
          showToast(estado.data.some((envio) => envio.estado === "FALLIDO")
            ? "❌ El correo no se envió. Corrige la dirección en el historial y reenvíalo."
            : "El envío quedó registrado. El estado se actualizará cuando el servidor confirme el resultado.");
          return;
        }
      }
      showToast("La recuperación sigue en curso. Actualiza el historial en unos segundos.");
    } finally {
      setRecuperandoCorreo(false);
    }
  }, [selectedQuotation, recuperandoCorreo, showToast]);

  const handleNuevaCotizacion = useCallback(() => {
    setItems([]);
    setView("create");
    setStep(1);
    setIdClienteSeleccionado(null);
  }, []);

  const openVersionModal = useCallback(() => {
    if (!selectedQuotation) return;
    const mapeados = (selectedQuotation.detalles || []).filter((d: CotizacionDetalleVista) => d.cantidad > 0).map((d: CotizacionDetalleVista) => ({
      id: d.idDetalle,
      tipoServicio: d.tipoServicio,
      magnitud: d.magnitud,
      instrumento: d.equipoDescripcion,
      norma: d.normaTecnica || "N/A",
      cantidad: d.cantidad,
      valorUnitario: Number(d.valorUnitario),
      lugarCalibracion: (d.sitio === "CLIENTE" ? "Sitio" : d.sitio === "INTERNO_USC" ? "Interno USC" : "Laboratorio") as QuoteItem["lugarCalibracion"],
    }));
    setCodigoBorrador(selectedQuotation.codigo);
    setModalItems(mapeados);
    setModalDescuento(selectedQuotation.descuento || 0);
    setModalViaticos(selectedQuotation.viaticos || 0);
    setIsVersionModalOpen(true);
  }, [selectedQuotation]);

  const calculateTotal = useCallback((listaItems: QuoteItem[], desc: number, viat: number) => {
    const subtotal = listaItems.reduce((acc, item) => acc + item.cantidad * item.valorUnitario, 0);
    return (subtotal + viat) * (1 - desc / 100);
  }, []);

  const guardarCotizacion = useCallback(async (estado: Estados) => {
    if (!idClienteSeleccionado) return;
    if (!plantillasCompletas) {
      showToast("⚠️ Las plantillas de documento no están completas. Configúrelas en Administración → Plantillas.");
      return;
    }

    // Validar que no haya filas incompletas
    const incompletas = items.some((i) => !i.instrumento?.trim() || !i.tipoServicio?.trim() || !i.magnitud?.trim());
    if (incompletas) {
      showToast("⚠️ Todos los ítems deben tener servicio, magnitud e instrumento seleccionados.");
      return;
    }

    // Validar tuplas únicas (instrumento + tipoServicio + lugarCalibracion)
    const tuplasVistas = new Set<string>();
    for (const item of items) {
      const clave = `${item.instrumento.trim().toLowerCase()}|${item.tipoServicio.trim().toLowerCase()}|${item.lugarCalibracion}`;
      if (tuplasVistas.has(clave)) {
        showToast(`⚠️ El instrumento "${item.instrumento}" con servicio "${item.tipoServicio}" en "${item.lugarCalibracion}" está duplicado. Ajuste la cantidad en una sola fila.`);
        return;
      }
      tuplasVistas.add(clave);
    }

    setIsSaving(true);
    try {
      const res = await crearCotizacion({

        idCliente: idClienteSeleccionado,
        viaticos,
        descuento,
        estado,
        detalles: items.map((i) => ({
          equipoDescripcion: i.instrumento,
          tipoServicio: i.tipoServicio,
          magnitud: i.magnitud,
          normaTecnica: i.norma,
          cantidad: i.cantidad,
          valorUnitario: i.valorUnitario,
          sitio: i.lugarCalibracion === "Sitio" ? "CLIENTE" : i.lugarCalibracion === "Interno USC" ? "INTERNO_USC" : "LABORATORIO",
        })),
      });

      if (res.ok) {
        showToast(`✅ Cotización guardada como ${estado}`);
        setView("list");
        setStep(1);
        setItems([]);
        setIdClienteSeleccionado(null);
        cargarCotizaciones(); // refrescar lista
      } else {
        showToast(`❌ Error: ${res.error}`);
      }
    } finally {
      setIsSaving(false);
    }
  }, [idClienteSeleccionado, viaticos, descuento, items, showToast, cargarCotizaciones, plantillasCompletas]);

  const handleEstadoChange = useCallback(async (id: number, nuevoEstado: Estados, codigo: string) => {
    if (nuevoEstado === Estados.RECHAZADA) {
      setRejectTargetId(id);
      setRejectMotivo("");
      return;
    }
    setUpdatingId(id);
    setErrorEstado(null);
    try {
      const res = await cambiarEstadoCotizacion(id, nuevoEstado, undefined, codigo);
      if (res.ok) {
        showToast(nuevoEstado === Estados.ENVIADA ? "Cotización en cola para enviar al cliente." : `✅ Estado actualizado a ${nuevoEstado}`);
        cargarCotizaciones(); // refrescar para obtener historial actualizado
      } else {
        setErrorEstado(`${codigo} · ${res.error ?? "No se pudo cambiar el estado."}`);
      }
    } catch {
      setErrorEstado(`${codigo} · No se pudo cambiar el estado. Intenta de nuevo.`);
    } finally {
      setUpdatingId(null);
    }
  }, [showToast, cargarCotizaciones]);

  const confirmarRechazo = useCallback(async () => {
    if (!rejectTargetId || !rejectMotivo.trim()) return;
    setUpdatingId(rejectTargetId);
    try {
      const res = await cambiarEstadoCotizacion(rejectTargetId, Estados.RECHAZADA, rejectMotivo.trim());
      if (res.ok) {
        showToast(`✅ Cotización rechazada`);
        cargarCotizaciones();
        setRejectTargetId(null);
        setRejectMotivo("");
      } else {
        showToast(`❌ Error: ${res.error}`);
      }
    } finally {
      setUpdatingId(null);
    }
  }, [rejectTargetId, rejectMotivo, showToast, cargarCotizaciones]);

  const saveNewVersion = useCallback(async (_auditForm: cambiospayload) => {
    if (!selectedQuotation) return;

    // Validar que no haya filas incompletas
    const incompletas = modalItems.some((i) => !i.instrumento?.trim() || !i.tipoServicio?.trim() || !i.magnitud?.trim());
    if (incompletas) {
      showToast("⚠️ Todos los ítems deben tener servicio, magnitud e instrumento seleccionados.");
      return;
    }

    // Validar tuplas únicas (instrumento + tipoServicio + lugarCalibracion)
    const tuplasVistas = new Set<string>();
    for (const item of modalItems) {
      const clave = `${item.instrumento.trim().toLowerCase()}|${item.tipoServicio.trim().toLowerCase()}|${item.lugarCalibracion}`;
      if (tuplasVistas.has(clave)) {
        showToast(`⚠️ El instrumento "${item.instrumento}" con servicio "${item.tipoServicio}" en "${item.lugarCalibracion}" está duplicado. Ajuste la cantidad en una sola fila.`);
        return;
      }
      tuplasVistas.add(clave);
    }

    setIsSaving(true);
    try {
      const res = await actualizarCotizacion({
        idCotizacion: selectedQuotation.idCotizacion,
        codigo: codigoBorrador ?? undefined,
        viaticos: modalViaticos,
        descuento: modalDescuento,
        detalles: modalItems.map((i) => ({
          idDetalle:i.id,
         equipoDescripcion: i.instrumento,
          tipoServicio: i.tipoServicio,
          magnitud: i.magnitud,
          normaTecnica: i.norma,
          cantidad: i.cantidad,
          valorUnitario: i.valorUnitario,
          sitio: i.lugarCalibracion === "Sitio" ? "CLIENTE" : i.lugarCalibracion === "Interno USC" ? "INTERNO_USC" : "LABORATORIO",
        })),
        cambios:_auditForm
      });

      if (res.ok) {
        showToast(`Versión guardada para ${res.data?.codigo ?? selectedQuotation.codigo}.`);
        setIsVersionModalOpen(false);
        setSelectedQuotation(null);
        await Promise.all([
          cargarCotizaciones(),
          loadTable("ordenes_trabajo", true),
          loadTable("recepciones_equipo", true),
        ]);
      } else {
        showToast(`❌ Error al actualizar: ${res.error}`);
      }
    } finally {
      setIsSaving(false);
    }
  }, [selectedQuotation, codigoBorrador, modalViaticos, modalDescuento, modalItems, showToast, cargarCotizaciones, setSelectedQuotation, loadTable]);

  const agregarFila = useCallback((target: "create" | "modal") => {
    const nuevaFila: QuoteItem = {
      id: Date.now() + Math.random(),
      tipoServicio: "",
      magnitud: "",
      instrumento: "",
      norma: "N/A",
      cantidad: 1,
      valorUnitario: 0,
      lugarCalibracion: "Laboratorio",
    };
    if (target === "create") setItems((prev) => [...prev, nuevaFila]);
    else setModalItems((prev) => [...prev, nuevaFila]);
  }, []);

  const eliminarFila = useCallback((idParaEliminar: number, target: "create" | "modal") => {
    if (target === "create") setItems((prev) => prev.filter((f) => f.id !== idParaEliminar));
    else setModalItems((prev) => prev.filter((f) => f.id !== idParaEliminar));
  }, []);

const manejarCambioFila = useCallback(<K extends keyof QuoteItem>(
  index: number,
  propiedad: K,
  valor: QuoteItem[K],
  target: "create" | "modal"
) => {
  const listaOrigen = target === "create" ? items : modalItems;
  const filasActualizadas = [...listaOrigen];
  const fila = { ...filasActualizadas[index] };

  if (propiedad === "tipoServicio") {
    fila.tipoServicio = valor as string;
    fila.magnitud = "";
    fila.instrumento = "";
    fila.norma = "N/A";
    fila.valorUnitario = 0;
  } else if (propiedad === "magnitud") {
    fila.magnitud = valor as string;
    fila.instrumento = "";
    fila.norma = "N/A";
    fila.valorUnitario = 0;
    if (valor === "Temperatura" || valor === "Humedad") {
      fila.lugarCalibracion = "Laboratorio";
    }
  } else if (propiedad === "instrumento") {
    const nuevoInst = (valor as string).trim();
    if (nuevoInst) {
      const yaExisteIdentico = listaOrigen.some(
        (f, i) =>
          i !== index &&
          f.instrumento?.trim().toLowerCase() === nuevoInst.toLowerCase() &&
          f.tipoServicio?.trim().toLowerCase() === fila.tipoServicio?.trim().toLowerCase() &&
          f.lugarCalibracion === fila.lugarCalibracion
      );
      if (yaExisteIdentico) {
        showToast(`⚠️ El instrumento "${nuevoInst}" ya está cotizado para "${fila.tipoServicio}" en ${fila.lugarCalibracion}. Modifique la cantidad en esa fila.`);
        return;
      }
    }
    fila.instrumento = valor as string;
    const tarifaEncontrada = tarifasOptions.find(
      (t) =>
        t.instrumento === valor &&
        t.magnitud === fila.magnitud &&
        t.tipoServicio === fila.tipoServicio
    );
    if (tarifaEncontrada) {
      fila.norma = tarifaEncontrada.norma;
      fila.valorUnitario = tarifaEncontrada.precio;
    } else {
      fila.norma = "N/A";
      fila.valorUnitario = 0;
    }
  } else if (propiedad === "lugarCalibracion") {
    const nuevoLugar = valor as QuoteItem["lugarCalibracion"];
    if (fila.instrumento) {
      const yaExisteIdentico = listaOrigen.some(
        (f, i) =>
          i !== index &&
          f.instrumento?.trim().toLowerCase() === fila.instrumento.trim().toLowerCase() &&
          f.tipoServicio?.trim().toLowerCase() === fila.tipoServicio?.trim().toLowerCase() &&
          f.lugarCalibracion === nuevoLugar
      );
      if (yaExisteIdentico) {
        showToast(`⚠️ Ya existe una fila para "${fila.instrumento}" en ${nuevoLugar} con servicio "${fila.tipoServicio}". Modifique la cantidad en esa fila.`);
        return;
      }
    }
    fila.lugarCalibracion = nuevoLugar;
  } else {
    // 👈 Solución: Mutamos directamente el borrador 'fila'
    fila[propiedad] = valor;
  }

  // 👈 Asignación limpia del borrador actualizado
  filasActualizadas[index] = fila;

  if (target === "create") setItems(filasActualizadas);
  else setModalItems(filasActualizadas);
}, [items, modalItems, tarifasOptions, showToast]);

  // ==========================================
  // DATOS DERIVADOS (useMemo)
  // ==========================================

  // Lista filtrada según búsqueda y estado
  const filtered: CotizacionVista[] = useMemo(() => {
    return (cotizacionesStore || []).filter((c) => {
      const matchSearch = !search ||
        c.codigo.toLowerCase().includes(search.toLowerCase()) ||
        (c.cliente?.razonSocial && c.cliente.razonSocial.toLowerCase().includes(search.toLowerCase()));
      const matchFilter = filterEstado === "Todos" || c.estado === filterEstado;
      return matchSearch && matchFilter;
    });
  }, [cotizacionesStore, search, filterEstado]);

  // Historial formateado para la cotización seleccionada (para Timeline)
  const historialFormateado: HistorialItem[] = useMemo(() => {
    if (!selectedQuotation?.historialEstados) return [];

    return selectedQuotation.historialEstados.map((h: HistorialEstadoCotizacionModel) => {
      console.log("entroo aqui ")
      console.log(h.idUsuario)
      const usuario = usuarios?.find((e) => e.idUsuario === h.idUsuario);
      console.log(usuario)
      return {
        id: h.id,
        estadoAnterior: h.estadoAnterior ?? null,
        estadoNuevo: h.estadoNuevo,
        idUsuario: h.idUsuario,
        createdAt: h.createdAt,
        usuario: usuario
          ? { nombreCompleto: usuario.nombreCompleto }
          : undefined,
      };
    });
  }, [selectedQuotation, usuarios]);
  const {data:sesion}=useSession()
  const nombre_ROL = sesion?.user 
    ? `${sesion.user.name}/${sesion.user?.role}` 
    : null
  // ==========================================
  // RENDER
  // ==========================================


  return (
    <div className="module-page" style={{ position: "relative" }}>
      <ToastNotification toast={toast} />
      <PlantillasIncompletasBanner estado={estadoPlantillas} />

      <VersionModal
         usu_rol={nombre_ROL??"no hay"}
        isOpen={isVersionModalOpen}
        onClose={() => setIsVersionModalOpen(false)}
        modalItems={modalItems}
        modalDescuento={modalDescuento}
        setModalDescuento={setModalDescuento}
        modalViaticos={modalViaticos}
        setModalViaticos={setModalViaticos}
        agregarFila={agregarFila}
        eliminarFila={eliminarFila}
        manejarCambioFila={manejarCambioFila}
        calculateTotal={calculateTotal}
        formatCurrency={formatCurrency}
        saveNewVersion={saveNewVersion}
        isSaving={isSaving}
        tarifasOptions={tarifasOptions}
        getMagnitudesByTipo={getMagnitudesByTipo}
        getInstrumentosByMagnitudAndTipo={getInstrumentosByMagnitudAndTipo}
              
      />

      <HeaderBar
        view={view}
        setView={setView}
        setStep={setStep}
        onNewQuote={handleNuevaCotizacion}
        plantillasCompletas={plantillasCompletas}
      />

      {view === "list" && (
        <>
          <div className="flex items-center gap-3 mb-4 flex-wrap">
            <div className="relative flex-1 min-w-56">
              <Search size={15} color="#9CA3AF" className="absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar cotización..."
                className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 font-medium placeholder:text-slate-400 outline-none transition focus:border-[#5680F9] focus:ring-2 focus:ring-[#5680F9]/10"
              />
            </div>
            <div className="flex gap-1 flex-wrap">
              {["Todos", ...Object.values(Estados)].map((f) => (
                <button
                  key={f}
                  onClick={() => setFilterEstado(f)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    filterEstado === f
                      ? "bg-[#5680F9] border-[#5680F9] text-[#FFF] shadow-[0_2px_8px_rgba(86,128,249,0.25)]"
                      : "bg-white border-slate-200 text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          {errorEstado && (
            <div role="alert" className="mb-3 flex items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <span>{errorEstado}</span>
              <button type="button" onClick={() => setErrorEstado(null)} aria-label="Cerrar aviso" className="font-bold">×</button>
            </div>
          )}
          <QuotationListTable
            filtered={filtered}
            setSelectedQuotation={setSelectedQuotation}
            formatCurrency={formatCurrency}
            onEstadoChange={handleEstadoChange}
            updatingId={updatingId}
          />

          {selectedQuotation && (
            <QuotationDetailView
              key={selectedQuotation.idCotizacion}
              onopentable={() => setHistorialAbierto(true)}
              selectedQuotation={selectedQuotation}
              openVersionModal={openVersionModal}
              setSelectedQuotation={setSelectedQuotation}
              formatCurrency={formatCurrency}
              historialitems={historialFormateado}
              loadingHistorial={loadingCotizaciones}
              enviosCorreo={enviosCorreo}
              cargandoEnviosCorreo={cargandoEnviosCorreo}
              onReintentarCorreo={handleReintentarCorreo}
              onReenviarDestinatario={handleReenviarDestinatario}
              onRecuperarCorreo={handleRecuperarCorreo}
              recuperandoCorreo={recuperandoCorreo}
          
            />
          )}
        </>
      )}

      {view === "create" && (
        <CreateQuotationWizard
          step={step}
          setStep={setStep}
          items={items}
          agregarFila={agregarFila}
          eliminarFila={eliminarFila}
          manejarCambioFila={manejarCambioFila}
          descuento={descuento}
          setDescuento={setDescuento}
          viaticos={viaticos}
          setViaticos={setViaticos}
          calculateTotal={calculateTotal}
          formatCurrency={formatCurrency}
          setView={setView}
          guardarCotizacion={guardarCotizacion}
          isSaving={isSaving}
          idClienteSeleccionado={idClienteSeleccionado}
          setIdClienteSeleccionado={setIdClienteSeleccionado}
          tarifasOptions={tarifasOptions}
          getMagnitudesByTipo={getMagnitudesByTipo}
          getInstrumentosByMagnitudAndTipo={getInstrumentosByMagnitudAndTipo}
        />
      )}

      {view === "catalog" && <CatalogTableView />}
      {view === "list" && historialAbierto && selectedQuotation && (
        <ModalHistorialCambios
          codigo_cotizacion={selectedQuotation.codigo}
          historial={selectedQuotation.historial_cambio.filter(
            (cambio) => cambio.idCotizacion === selectedQuotation.idCotizacion,
          )}
          eventosComerciales={eventosComerciales}
          isLoading={cargandoEventosComerciales}
          isOpen={historialAbierto}
          onClose={() => setHistorialAbierto(false)}
        />
      )}

      {rejectTargetId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl border border-slate-100">
            <h3 className="text-base font-bold text-slate-800">Rechazar cotización</h3>
            <p className="text-xs text-slate-500 mt-1">Es obligatorio indicar el motivo del rechazo.</p>
            <textarea
              value={rejectMotivo}
              onChange={(e) => setRejectMotivo(e.target.value)}
              rows={3}
              placeholder="Describe el motivo del rechazo..."
              className="w-full mt-4 px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-[#5680F9] focus:ring-2 focus:ring-[#5680F9]/10 resize-none"
            />
            <div className="flex justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={() => { setRejectTargetId(null); setRejectMotivo(""); }}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-500 text-xs font-bold hover:bg-slate-50 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!rejectMotivo.trim() || updatingId === rejectTargetId}
                onClick={confirmarRechazo}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 transition-colors disabled:opacity-50"
              >
                {updatingId === rejectTargetId ? "Rechazando..." : "Confirmar rechazo"}
              </button>
            </div>
          </div>
        </div>
      )}

      <AiAgentWidget activeContext={selectedQuotation} />
    </div>
  );
}
