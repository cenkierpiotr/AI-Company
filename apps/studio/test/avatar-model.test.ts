import { describe, expect, it } from 'vitest';
import { initials, photoSrc } from '../src/avatar/avatar-model';

describe('studio avatar-model', () => {
  it('inicjaly i zrodlo zdjecia', () => {
    expect(initials('Agent Ewa Kowal')).toBe('EK');
    expect(photoSrc('ag-1', 'ai')).toBe('/avatars/ag-1.svg');
    expect(photoSrc('u', 'human')).toBeNull();
  });
});

describe('photoSrc: photo_ref UUID', () => {
  it('UUID wskazuje endpoint serwujacy zdjecie', () => {
    expect(photoSrc('ag-1', 'ai', '3f2504e0-4f89-41d3-9a0c-0305e82c3301')).toBe('/api/v1/identity-photos/3f2504e0-4f89-41d3-9a0c-0305e82c3301/image');
  });
});
