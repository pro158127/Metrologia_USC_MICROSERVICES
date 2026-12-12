/** Obtiene una variable requerida sin introducir credenciales de respaldo en el código. */
export function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`La variable de entorno ${name} es obligatoria.`);
  return value;
}
