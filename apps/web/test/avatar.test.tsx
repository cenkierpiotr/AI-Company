import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Avatar } from '../src/avatar/Avatar.js';
import { avatarColor, initials, photoSrc } from '../src/avatar/avatar-model.js';
import { AddressBookList, type ContactView } from '../src/components/AddressBookView.js';
import { ZoneList } from '../src/inbox/ZoneList.js';

describe('avatar-model', () => {
  it('inicjaly: pomija prefiks Agent, polskie znaki', () => {
    expect(initials('Agent Łukasz Nowak')).toBe('ŁN');
    expect(initials('')).toBe('?');
  });
  it('kolor deterministyczny', () => {
    expect(avatarColor('a1')).toBe(avatarColor('a1'));
  });
  it('photoSrc: https/sciezka, AI bez photo_ref null (portret z puli), czlowiek bez zdjecia null, odrzuca javascript:', () => {
    expect(photoSrc('x', 'human', 'https://h/p.png')).toBeNull();
    expect(photoSrc('x', 'human', '//evil.example/a.png')).toBeNull();
    expect(photoSrc('x', 'human', '/ui/avatars/p0001-96.webp')).toBe('/ui/avatars/p0001-96.webp');
    expect(photoSrc('x', 'human', '/ui/avatars/../../etc/passwd')).toBeNull();
    expect(photoSrc('ag-1', 'ai')).toBeNull();
    expect(photoSrc('u', 'human')).toBeNull();
    expect(photoSrc('u', 'human', 'javascript:alert(1)')).toBeNull();
    expect(photoSrc('../x', 'ai')).toBeNull();
  });
});

describe('Avatar', () => {
  it('czlowiek bez zdjecia: inicjaly, bez plakietki AI', () => {
    const h = renderToStaticMarkup(createElement(Avatar, { id: 'u1', name: 'Anna Lumera' }));
    expect(h).toContain('AL');
    expect(h).not.toContain('>AI<');
  });
  it('agent AI: zdjecie i plakietka AI, etykieta dostepnosci', () => {
    const h = renderToStaticMarkup(createElement(Avatar, { id: 'ag-1', name: 'Agent Ksiegowy', kind: 'ai' }));
    expect(h).toMatch(/\/ui\/avatars\/p\d{4}-96\.webp/);
    expect(h).toContain('>AI<');
    expect(h).toContain('pracownik AI');
  });
});

describe('uzycie w widokach', () => {
  it('ksiazka adresowa renderuje awatar agenta', () => {
    const c: ContactView = {
      id: 'ag-7', kind: 'agent', first_name: 'Agent', last_name: 'Zakupy', email: null, phone: null, photo_ref: null,
      job_title: null, department: null, min_role: 'approver', archived: false,
    };
    expect(renderToStaticMarkup(createElement(AddressBookList, { contacts: [c] }))).toContain('data-kind="ai"');
  });
  it('inbox: awatar agenta tylko gdy jest agentId', () => {
    const items = [
      { id: 'i1', type: 'intent.task.x', zone: 'routine' as const, agentId: 'ag-2', agentName: 'Agent Kadry' },
      { id: 'i2', type: 'intent.task.y', zone: 'routine' as const },
    ];
    const h = renderToStaticMarkup(createElement(ZoneList, { items, selectedId: undefined, onSelect: () => undefined }));
    expect(h.match(/data-kind="ai"/g)?.length).toBe(1);
  });
});

describe('photoSrc: photo_ref UUID', () => {
  it('UUID wskazuje endpoint serwujacy zdjecie, rowniez dla czlowieka', () => {
    const ref = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';
    expect(photoSrc('x', 'human', ref)).toBe('/api/v1/identity-photos/3f2504e0-4f89-41d3-9a0c-0305e82c3301/image');
    expect(photoSrc('ag-1', 'ai', ref)).toBe('/api/v1/identity-photos/3f2504e0-4f89-41d3-9a0c-0305e82c3301/image');
  });
});
