import type { PermisosModulo } from '../types/fastify.js';

/** Normaliza los permisos del rol tanto al iniciar sesión como al autorizar peticiones. */
export function permisosDeSesion(nombreRol: string, permisosRaw: unknown): { permisos: PermisosModulo } {
  let valor = permisosRaw;
  if (typeof valor === 'string') {
    try { valor = JSON.parse(valor); } catch { return { permisos: {} }; }
  }
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return { permisos: {} };
  const raiz = valor as { permisos?: unknown };
  if (!raiz.permisos || typeof raiz.permisos !== 'object' || Array.isArray(raiz.permisos)) return { permisos: {} };
  const permisos = raiz.permisos as PermisosModulo;
  if (nombreRol !== 'Director Técnico') return { permisos };
  return { permisos: { ...permisos, cotizaciones: { ...permisos.cotizaciones, consultar: true } } };
}
