import { describe, expect, it } from 'vitest';
import { META_ENUM_KEYS, assertMetaValueShape, validateMeta } from '../../src/audit/meta.js';

const UUID = '123e4567-e89b-12d3-a456-426614174000';

describe('wartości meta: enumy per klucz', () => {
  it('przyjmuje slugi i UUID dla wszystkich kluczy enumowych', () => {
    for (const k of META_ENUM_KEYS) {
      expect(() => validateMeta({ [k]: 'ok_value.v1:a-b' }), k).not.toThrow();
      expect(() => validateMeta({ [k]: UUID }), k).not.toThrow();
    }
  });

  it('odrzuca wielkie litery, znaki spoza wzorca i za długie wartości', () => {
    for (const k of META_ENUM_KEYS.values()) {
      if (k === 'sku') continue;
      expect(() => validateMeta({ [k]: 'Ab' }), k).toThrow(/wzorca enum/);
    }
    expect(() => validateMeta({ role: 'a/b' })).toThrow(/wzorca enum/);
    expect(() => validateMeta({ role: '_x' })).toThrow(/wzorca enum/);
    expect(() => validateMeta({ department: 'a'.repeat(65) })).toThrow(/wzorca enum/);
    expect(() => validateMeta({ department: 'ąę' })).toThrow(/wzorca enum/);
  });

  it('sku dopuszcza wielkie litery, kropki i ukośnik', () => {
    expect(() => validateMeta({ sku: 'AB-12.3/X' })).not.toThrow();
    expect(() => validateMeta({ sku: '-x' })).toThrow();
  });

  it('klucze *_id: UUID albo kod do 64 znaków', () => {
    expect(() => validateMeta({ project_id: UUID, risk_id: 'R-001', id: 'a.b:c' })).not.toThrow();
    expect(() => validateMeta({ project_id: 'a'.repeat(65) })).toThrow(/UUID lub kodem/);
    expect(() => validateMeta({ project_id: 'a/b' })).toThrow(/UUID lub kodem/);
  });

  it('klucze spoza enumów nie podlegają wzorcowi slug', () => {
    expect(() => validateMeta({ event_x: 1 } as never)).toThrow(/allowli/);
    expect(() => validateMeta({ status: 'Ok-Mixed' })).not.toThrow();
  });
});

describe('event: wzorce subskrypcji webhookow', () => {
  it('przepuszcza *, invoice.* i invoice.created', () => {
    for (const v of ['*', 'invoice.*', 'invoice.created']) expect(() => assertMetaValueShape('event', v)).not.toThrow();
  });
  it('odrzuca spacje i wielkie litery', () => {
    for (const v of ['Invoice created', 'a b']) expect(() => assertMetaValueShape('event', v)).toThrow();
  });
});
