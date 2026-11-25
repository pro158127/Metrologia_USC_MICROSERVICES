"use client";

import { useDbActions,useDbTable,useRevisionTablas } from "@/app/componets/tables_recharge";
import type RealtimeTablesState from "@/tipos/store";
import { ChevronDown,Menu,Ruler,X } from "lucide-react";
import { useSession } from "next-auth/react";
import { useEffect,useId,useRef,useState } from "react";


import {
eliminarNotificacion,
eliminarTodasLasNotificaciones,
getHistorialCompletoNotificaciones,
marcarNotificacionComoLeida,
marcarTodasComoLeidas
} from '@/app/action_module/notify'; // Ajusta la ruta a tu archivo de funciones

const priorityStyles: Record<string, { bg: string; text: string; label: string }> = {
  ALTA: { bg: "#FEE2E2", text: "#991B1B", label: "Alta" },
  MEDIA: { bg: "#FEF3C7", text: "#92400E", label: "Media" },
  BAJA: { bg: "#E0F2FE", text: "#075985", label: "Baja" },
};


export default function NotificationCenter() {
  const [showPanel, setShowPanel] = useState(false);
  const idPanel = useId();
  const contenedor = useRef<HTMLDivElement>(null);
  const campana = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!showPanel) return;
    const cerrarFuera = (evento: PointerEvent) => {
      if (evento.target instanceof Node && !contenedor.current?.contains(evento.target)) setShowPanel(false);
    };
    const cerrarConEscape = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape") return;
      setShowPanel(false);
      campana.current?.focus();
    };
    document.addEventListener("pointerdown", cerrarFuera);
    document.addEventListener("keydown", cerrarConEscape);
    return () => {
      document.removeEventListener("pointerdown", cerrarFuera);
      document.removeEventListener("keydown", cerrarConEscape);
    };
  }, [showPanel]);
  const notificaciones = useDbTable("notificaciones");
  const { setDbState } = useDbActions();
  const { data: session } = useSession();
  const currentUserId = session?.user?.id_user;

  // Estado local para manejar las transiciones de salida
  const [exitingIds, setExitingIds] = useState<number[]>([]);

  // Filtramos para mostrar únicamente las que NO han sido vistas
  const activeNotifications = notificaciones.filter((n) => !n.visto);
  const unreadCount = activeNotifications.length;

  const formatTime = (dateInput: string | Date) => {
    const d = new Date(dateInput);
    return d.toLocaleDateString("es-ES", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const revision = useRevisionTablas("notificaciones");
  useEffect(() => {
    if (!currentUserId) return;
    let activo = true;
    const timer = window.setTimeout(async () => {
      const { success, data } = await getHistorialCompletoNotificaciones(currentUserId);
      if (activo && success && Array.isArray(data)) {
        setDbState((prev): RealtimeTablesState => ({ ...prev, notificaciones: data }));
      }
    }, 120);
    return () => {
      activo = false;
      window.clearTimeout(timer);
    };
  }, [currentUserId, revision, setDbState]);

  // 1. Marcar una sola notificación como leída
  const handleMarkAsRead = async (idNotificacion: number) => {
    setExitingIds((prev) => [...prev, idNotificacion]);

    setTimeout(async () => {
      try {
        // Ejecución de tu Server Action original
        const result = await marcarNotificacionComoLeida(idNotificacion);

        if (result.success) {
          setDbState((prev) => ({
            ...prev,
            notificaciones: prev.notificaciones.map((n) =>
              n.idNotificacion === idNotificacion ? { ...n, visto: true } : n
            ),
          }));
        }
      } catch (error) {
        console.error("Error al actualizar la notificación:", error);
      } finally {
        setExitingIds((prev) => prev.filter((id) => id !== idNotificacion));
      }
    }, 300);
  };

  // 2. Eliminar una sola notificación de forma permanente
  const handleDelete = async (idNotificacion: number) => {
    setExitingIds((prev) => [...prev, idNotificacion]);

    setTimeout(async () => {
      try {
        // Ejecución de tu Server Action original
        const result = await eliminarNotificacion(idNotificacion);

        if (result.success) {
          setDbState((prev) => ({
            ...prev,
            notificaciones: prev.notificaciones.filter((n) => n.idNotificacion !== idNotificacion),
          }));
        } else {
          setExitingIds((prev) => prev.filter((id) => id !== idNotificacion));
        }
      } catch (error) {
        console.error("Error al eliminar la notificación:", error);
        setExitingIds((prev) => prev.filter((id) => id !== idNotificacion));
      }
    }, 300);
  };

  // 3. NUEVA: Marcar ABSOLUTAMENTE TODAS como leídas para el usuario actual
  const handleMarkAllAsRead = async () => {
    if (!currentUserId) return;

    try {
      const result = await marcarTodasComoLeidas(Number(currentUserId));

      if (result.success) {
        setDbState((prev) => ({
          ...prev,
          notificaciones: prev.notificaciones.map((n) => ({ ...n, visto: true })),
        }));
      }
    } catch (error) {
      console.error("Error al marcar todas las notificaciones:", error);
    }
  };

  // 4. NUEVA: Vaciar el historial por completo para el usuario actual
  const handleClearAll = async () => {
    if (!currentUserId) return;

    try {
      const result = await eliminarTodasLasNotificaciones(Number(currentUserId));

      if (result.success) {
        setDbState((prev) => ({
          ...prev,
          notificaciones: [], // Vaciamos por completo el array local de notificaciones
        }));
      }
    } catch (error) {
      console.error("Error al eliminar todas las notificaciones:", error);
    }
  };

  return (
<div ref={contenedor} className="inline-block text-left sm:relative">
      {/* Botón de la Campana con Contador */}
      <button
        ref={campana}
        type="button"
        aria-expanded={showPanel}
        aria-controls={idPanel}
        onClick={() => setShowPanel((abierto) => !abierto)}
        className="relative p-2 text-gray-600 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-blue-600 transition-colors duration-200"
      >
        <span className="sr-only">Ver notificaciones</span>
        <svg
          className="h-6 w-6"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth="1.5"
          stroke="currentColor"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0"
          />
        </svg>

        {unreadCount > 0 && (
          <span className="absolute top-0 right-0 inline-flex items-center justify-center px-2 py-1 text-xs font-bold leading-none text-red-100 transform translate-x-1/3 -translate-y-1/3 bg-red-600 rounded-full animate-pulse">
            {unreadCount}
          </span>
        )}
      </button>

      {/* Panel Desplegable de Notificaciones */}
      {showPanel && (
        <section id={idPanel} aria-label="Notificaciones"
          className="absolute inset-x-2 top-full z-50 mt-2 flex max-h-[min(31rem,calc(100dvh_-_5rem))] min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl sm:left-auto sm:right-0 sm:w-96 sm:max-w-[calc(100vw_-_2rem)]">

          {/* Cabecera del Panel */}
          <div className="flex shrink-0 items-start justify-between gap-2 border-b border-gray-100 bg-gray-50 px-3 py-2 sm:p-4">
            <div>
              <h3 className="font-semibold text-gray-800 text-sm">Notificaciones</h3>
              <p className="text-xs text-gray-500">Tienes {unreadCount} por leer</p>
            </div>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button type="button" onClick={handleMarkAllAsRead}
                  className="rounded-md px-2 py-2 text-xs font-medium text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-600">
                  Marcar todo leído
                </button>
              )}
              <button type="button" aria-label="Cerrar notificaciones" onClick={() => {
                setShowPanel(false);
                campana.current?.focus();
              }} className="rounded-md p-2 text-slate-600 hover:bg-slate-200 focus-visible:outline-2 focus-visible:outline-blue-600">
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Cuerpo / Lista de Alertas */}
          <div className="min-h-0 flex-1 divide-y divide-gray-100 overflow-y-auto overscroll-contain">
            {activeNotifications.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm flex flex-col items-center justify-center gap-2">
                <svg className="w-8 h-8 text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <span>¡Todo al día! No hay notificaciones nuevas.</span>
              </div>
            ) : (
              activeNotifications.map((n) => {
                const style = priorityStyles[n.nivelPrioridad] || { bg: "#F3F4F6", text: "#374151", label: n.nivelPrioridad };
                const isExiting = exitingIds.includes(n.idNotificacion);

                return (
                  <div
                    key={n.idNotificacion}
                    className={`px-3 py-2.5 hover:bg-gray-50 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-3 sm:p-4 transition-all duration-300 transform ${
                      isExiting ? "opacity-0 scale-95 translate-x-4 max-h-0 p-0 overflow-hidden" : "opacity-100"
                    }`}
                  >
                    {/* Indicador de Prioridad Estilizado por ti */}
                    <div className="col-start-1 row-start-1">
                      <span
                        className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider"
                        style={{ backgroundColor: style.bg, color: style.text }}
                      >
                        {style.label}
                      </span>
                    </div>

                    {/* Contenido de la Alerta */}
                    <div className="col-start-1 row-start-2 min-w-0 sm:col-start-2 sm:row-start-1">
                      <p className="text-sm text-gray-700 font-medium break-words leading-snug">
                        {n.mensaje}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 break-all text-xs text-gray-500">
                        <span className="bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded font-mono uppercase text-[10px]">
                          {n.modulo}
                        </span>
                        <span>•</span>
                        <span>{formatTime(n.createdAt)}</span>
                      </div>
                    </div>

                    {/* Botones de Acción Rápidos (Check y Eliminar) */}
                    <div className="col-start-2 row-span-2 row-start-1 flex items-start gap-1 sm:col-start-3 sm:row-span-1 sm:flex-col">
                      <button
                        onClick={() => handleMarkAsRead(n.idNotificacion)}
                        aria-label="Marcar como leída"
                        title="Marcar como leída"
                        className="grid min-h-10 min-w-10 place-items-center text-gray-500 hover:text-green-600 hover:bg-green-50 rounded transition-all"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      </button>
                      <button
                        onClick={() => handleDelete(n.idNotificacion)}
                        aria-label="Eliminar notificación"
                        title="Eliminar permanentemente"
                        className="grid min-h-10 min-w-10 place-items-center text-gray-500 hover:text-red-600 hover:bg-red-50 rounded transition-all"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Pie de Panel (Limpieza de Historial Completo) */}
          {notificaciones.length > 0 && (
            <div className="shrink-0 p-2.5 bg-gray-50 border-t border-gray-100 text-center">
              <button
                onClick={handleClearAll}
                className="text-xs text-gray-500 hover:text-red-600 font-medium transition-colors w-full py-1 rounded hover:bg-red-50/50"
              >
                Limpiar historial por completo
              </button>
            </div>
          )}

        </section>
      )}
    </div>
  );
}

export function Header({ moduleTitle, isSidebarOpen, setIsSidebarOpen, onOpenProfile }: { moduleTitle: string; isSidebarOpen: boolean; setIsSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>; onOpenProfile: () => void }) {

  const [, setShowPanel] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const  {data:session}=useSession();




const getInitials = (fullName: string | null | undefined): string => {
  if (!fullName) return "";

  return fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean)       // Filtra cualquier string vacío por seguridad
    .map(name => name.charAt(0)) // charAt(0) es más seguro que name[0] en TS
    .slice(0, 2)
    .join('')
    .toUpperCase();
};
const inital=getInitials(session?.user?.name)






  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/85 backdrop-blur-xl shadow-sm">
      <div className="flex h-16 items-center justify-between px-4 sm:px-6">

        {/* SECCIÓN IZQUIERDA: Botón Sidebar + Logo + Título */}
        <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          {/* Botón de Menú (Hamburguesa) - Integrado y alineado dentro del flujo */}
          {!isSidebarOpen && (
            <button
              onClick={() => setIsSidebarOpen(true)}
              className="rounded-xl p-2 touch-target text-slate-600 hover:bg-slate-100 active:bg-slate-200 transition-colors"
              aria-label="Abrir menú de navegación"
            >
              <Menu size={22} />
            </button>
          )}

          {/* Logo (Oculto en celulares muy pequeños si el título del módulo es muy largo) */}
          <div className="hidden xs:inline-flex items-center gap-2 rounded-2xl bg-slate-900/5 px-3 py-2 text-slate-900 shadow-sm shrink-0">
            <Ruler size={16} color="#6366F1" />
            <span className="text-sm font-semibold hidden md:inline">MetroSoft USC</span>
          </div>

          {/* Título del módulo activo */}
          <div className="truncate">
            <div className="text-sm font-semibold text-slate-950 truncate max-w-[150px] sm:max-w-xs md:max-w-md">
              {moduleTitle}
            </div>
          </div>
        </div>

        {/* SECCIÓN DERECHA: Notificaciones + Perfil de Usuario */}
<div className="flex items-center gap-2 sm:gap-3 shrink-0">

          {/* Notificaciones */}
          <NotificationCenter />

          {/* Menú de Usuario */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowUserMenu((prev) => !prev);
                setShowPanel(false);
              }}
              className={`flex items-center gap-2 sm:gap-3 rounded-2xl border border-slate-200 bg-white p-1.5 sm:px-3 sm:py-2 transition ${
                showUserMenu ? "shadow-sm bg-slate-50" : "shadow-none"
              }`}
            >
              {/* Círculo con Iniciales */}
              <div className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-slate-950 text-xs sm:text-sm font-medium text-white shrink-0">
                {inital}
              </div>

              {/* Nombre y Cargo (Ocultos en móvil para priorizar espacio) */}
              <div className="hidden md:flex flex-col text-left">
                <span className="text-sm font-medium text-slate-950 leading-none mb-1">{session?.user.name}</span>
                <span className="text-xs text-slate-500">{session?.user.role}</span>
              </div>

              <ChevronDown size={14} className="text-slate-500" />
            </button>

            {/* Desplegable de Usuario */}
            {showUserMenu && (
              <div className="absolute right-0 top-13 sm:top-14 w-48 overflow-hidden rounded-[20px] border border-slate-200 bg-white shadow-[0_24px_80px_-24px_rgba(15,23,42,0.25)]">
                {/* Información básica de usuario visible también en móvil */}
                <div className="px-4 py-3 border-b border-slate-200/70 md:hidden">
                  <p className="text-sm font-semibold text-slate-950">{session?.user?.name}</p>
                  <p className="text-xs text-slate-500 truncate">{session?.user?.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onOpenProfile();
                    setShowUserMenu(false);
                  }}
                  className="w-full px-4 py-2.5 text-left text-sm text-slate-700 transition hover:bg-slate-50"
                >
                  Mi perfil
                </button>
                <button
                  type="button"
                  className="w-full px-4 py-2.5 text-left text-sm text-slate-700 transition hover:bg-slate-50"
                >
                  Configuración
                </button>
              </div>
            )}
          </div>

        </div>
      </div>
    </header>
  );
}
