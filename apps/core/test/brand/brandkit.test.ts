import { describe, expect, it } from 'vitest';
import { validateBrandKit, type BrandKitInput } from '../../src/brand/index.js';

const ok: BrandKitInput = {
  companyName: 'Firma Sp. z o.o.', companyLine: 'NIP 1234567890, ul. Testowa 1, 00-001 Warszawa',
  contactEmail: 'kontakt@firma.pl', primaryColor: '#112233', logoUrl: 'https://cdn.firma.pl/logo.png', logoBytes: 100_000,
};

describe('validateBrandKit', () => {
  it('akceptuje poprawny kit', () => {
    expect(validateBrandKit(ok)).toEqual({ ok: true, errors: [] });
  });
  it('wymaga obowiazkowych pol stopki', () => {
    for (const f of ['companyName', 'companyLine', 'contactEmail'] as const) {
      const r = validateBrandKit({ ...ok, [f]: '  ' });
      expect(r.ok).toBe(false);
      expect(r.errors.some((e) => e.field === f)).toBe(true);
    }
  });
  it('odrzuca logo bez https', () => {
    for (const u of ['http://x.pl/a.png', 'data:image/png;base64,AAAA', '//x.pl/a.png', 'javascript:alert(1)']) {
      expect(validateBrandKit({ ...ok, logoUrl: u }).ok).toBe(false);
    }
  });
  it('odrzuca zbyt duze logo i zly kolor, logo opcjonalne', () => {
    expect(validateBrandKit({ ...ok, logoBytes: 600_000 }).ok).toBe(false);
    expect(validateBrandKit({ ...ok, primaryColor: 'red' }).ok).toBe(false);
    const noLogo: BrandKitInput = { ...ok };
    delete noLogo.logoUrl;
    delete noLogo.logoBytes;
    expect(validateBrandKit(noLogo).ok).toBe(true);
  });
  it('logo wymaga rozmiaru', () => {
    const noSize: BrandKitInput = { ...ok };
    delete noSize.logoBytes;
    expect(validateBrandKit(noSize).ok).toBe(false);
  });
});
