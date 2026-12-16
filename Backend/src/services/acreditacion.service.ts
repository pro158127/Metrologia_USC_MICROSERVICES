export function esAcreditado(tipoServicio?: string | null): boolean {
  const tipo = (tipoServicio ?? '').trim().toUpperCase();
  return tipo.includes('ACREDITAD') && !tipo.includes('NO ACREDITAD');
}
