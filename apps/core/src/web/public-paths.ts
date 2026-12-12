// Sciezki UI dostepne bez sesji: logowanie, kanal anonimowy M1-T15, zasoby Next oraz zasoby PWA (M2-T07).
// Manifest i service worker przegladarka pobiera bez ciasteczek, wiec musza byc publiczne (nie zawieraja danych).
const EXACT = new Set(['/login', '/zgloszenie', '/manifest.webmanifest', '/sw.js']);

export const isPublicPath = (path: string): boolean =>
  EXACT.has(path) || path.startsWith('/_next/') || path.startsWith('/icons/') || path.startsWith('/fonts/') || path === '/icon.svg';
