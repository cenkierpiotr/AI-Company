import { describe, expect, it } from 'vitest';
import { isPublicPath } from '../../core/src/web/public-paths.js';

describe('sciezki publiczne PWA', () => {
  it('manifest, service worker i ikony dzialaja bez sesji', () => {
    for (const p of ['/manifest.webmanifest', '/sw.js', '/icons/icon-192.png', '/login', '/zgloszenie']) {
      expect(isPublicPath(p)).toBe(true);
    }
  });
  it('reszta wymaga sesji', () => {
    for (const p of ['/inbox', '/', '/sw.js.map', '/icons', '/iconsX/a.png', '/manifest.webmanifest/x']) {
      expect(isPublicPath(p)).toBe(false);
    }
  });
});
