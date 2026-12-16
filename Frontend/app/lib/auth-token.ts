import 'server-only';
import { SignJWT } from 'jose';

export async function generarTokenBackend(payload: Record<string, unknown>): Promise<string> {
  const valor = process.env.AUTH_SECRET;
  if (!valor) throw new Error('AUTH_SECRET no está configurado.');
  const secret = new TextEncoder().encode(valor);
  
  // Genera un JWS firmado válido para @fastify/jwt
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(secret);
}
