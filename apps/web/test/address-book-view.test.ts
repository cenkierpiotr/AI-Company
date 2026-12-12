import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AddressBookDetail, AddressBookList, type ContactView } from '../src/components/AddressBookView.js';
import { visibleNav } from '../src/nav.js';

const c: ContactView = {
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'human',
  first_name: 'Anna',
  last_name: 'Testowa',
  email: null,
  phone: null,
  photo_ref: null,
  job_title: 'Księgowa',
  department: 'Finanse',
  min_role: 'approver',
  archived: false,
};

describe('AddressBookView', () => {
  it('lista renderuje kontakty z linkiem do szczegolow', () => {
    const html = renderToStaticMarkup(createElement(AddressBookList, { contacts: [c] }));
    expect(html).toContain('Anna Testowa');
    expect(html).toContain('Finanse');
    expect(html).toContain(`/ksiazka-adresowa/${c.id}`);
  });
  it('stan pusty i blad', () => {
    expect(renderToStaticMarkup(createElement(AddressBookList, { contacts: [] }))).toContain('Brak kontaktów');
    expect(renderToStaticMarkup(createElement(AddressBookList, { contacts: [], error: 'Awaria' }))).toContain('Awaria');
  });
  it('szczegoly: mail ukryty dla roli bez uprawnien, widoczny gdy jest w danych', () => {
    expect(renderToStaticMarkup(createElement(AddressBookDetail, { contact: c }))).toContain('ukryty dla Twojej roli');
    const html = renderToStaticMarkup(createElement(AddressBookDetail, { contact: { ...c, email: 'a@firma.example' } }));
    expect(html).toContain('a@firma.example');
    expect(renderToStaticMarkup(createElement(AddressBookDetail, { contact: null }))).toContain('Nie ma takiego kontaktu');
  });
  it('nav: pozycja dla approvera, nie dla viewera', () => {
    expect(visibleNav('approver').some((i) => i.href === '/ksiazka-adresowa')).toBe(true);
    expect(visibleNav('viewer').some((i) => i.href === '/ksiazka-adresowa')).toBe(false);
  });
  it('szczegoly: kanaly, profil osobowosciowy i styl komunikacji', () => {
    const html = renderToStaticMarkup(
      createElement(AddressBookDetail, {
        contact: { ...c, kind: 'agent', channels: ['email', 'chat'], preferred_channel: 'chat', personality_profile: 'Rzeczowa', communication_style: 'Krotkie zdania' },
      }),
    );
    expect(html).toContain('e-mail, czat (preferowany)');
    expect(html).toContain('Rzeczowa');
    expect(html).toContain('Krotkie zdania');
  });
});
