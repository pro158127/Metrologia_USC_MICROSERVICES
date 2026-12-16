type Resultado = { error?: string };
type RespaldoPostgres = Resultado & { key?: string };

export async function ejecutarRespaldoProgramado(
  respaldarPostgres: () => Promise<RespaldoPostgres>,
  respaldarArchivos: () => Promise<Resultado>,
  aplicarRetencion: () => Promise<Resultado>,
) {
  const [db, archivos] = await Promise.allSettled([respaldarPostgres(), respaldarArchivos()]);
  const falloPostgres = db.status === 'rejected' || !!db.value.error || !db.value.key;
  const falloArchivos = archivos.status === 'rejected' || !!archivos.value.error;
  if (falloPostgres || falloArchivos) {
    const fallos = [falloPostgres && 'PostgreSQL', falloArchivos && 'archivos'].filter(Boolean);
    throw new Error(`Falló el respaldo de ${fallos.join(' y ')}. Se omitió la retención.`);
  }

  const retencion = await aplicarRetencion();
  if (retencion.error) throw new Error('El respaldo se guardó, pero falló la retención.');
  return { db: db.value, archivos: archivos.value, retencion };
}
