import type { FastifyRequest } from 'fastify';

export const COOKIE_SECURE = '__Host-acos_session';
export const COOKIE_PLAIN = 'acos_session';

export const cookieName = (secure: boolean): string => (secure ? COOKIE_SECURE : COOKIE_PLAIN);

export function readCookie(req: Pick<FastifyRequest, 'headers'>, name: string): string | undefined {
  const raw = req.headers.cookie;
  if (typeof raw !== 'string') return undefined;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

// __Host-: Secure, Path=/, bez Domain. SameSite=Strict + HttpOnly zawsze.
export function sessionCookie(secure: boolean, token: string, maxAgeSec: number): string {
  return `${cookieName(secure)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}

export function clearCookie(secure: boolean): string {
  return sessionCookie(secure, '', 0);
}
