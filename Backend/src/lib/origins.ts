/** Lista explícita de orígenes web confiables para HTTP y Socket.IO. */
export function getAllowedOrigins(): string[] {
  const configured = process.env.CORS_ORIGINS || process.env.FRONTEND_URL || 'http://localhost:3000';
  return [...new Set(configured.split(',').map((origin) => origin.trim()).filter(Boolean))];
}
