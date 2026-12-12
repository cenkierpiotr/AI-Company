import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DraftView } from '../src/inbox/DraftView.js';
import { applyEdit, editableField } from '../src/inbox/edit.js';
import { lineDiff } from '../src/inbox/diff.js';
import { renderDraft } from '../src/inbox/render-draft.js';

const decode = (s: string): string =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

function renderedBody(type: string, payload: Record<string, unknown>): string {
  const html = renderToStaticMarkup(createElement(DraftView, { type, payload }));
  const m = /<pre[^>]*data-testid="draft-body"[^>]*>([\s\S]*?)<\/pre>/.exec(html);
  if (!m) throw new Error('brak pre[data-testid=draft-body]');
  return decode(m[1]!);
}

const EMAIL = {
  to: ['anna@example.com'],
  subject: 'Re: Oferta',
  body: 'Dzień dobry,\n\ndziękuję za ofertę.\nPozdrawiam',
};
const PAYMENT = { recipient: 'ACME Sp. z o.o.', iban: 'PL61109010140000071219812874', amount: 1250.5, currency: 'PLN', title: 'Faktura 12/2026' };
const TASK = { title: 'Zaktualizuj notatki', description: 'Dopisz ustalenia.', due: '2026-12-05' };

describe('DraftView: etykieta AI (art. 50 AI Act)', () => {
  it('widoczna etykieta obok tresci szkicu', () => {
    const html = renderToStaticMarkup(createElement(DraftView, { type: 'intent.email.draft_reply', payload: { to: ['a@b.pl'], subject: 'x', body: 'y' } }));
    expect(html).toContain('data-testid="ai-label"');
    expect(html).toContain('Treść wygenerowana przez system AI');
  });
});

describe('renderDraft: kanoniczny tekst szkicu', () => {
  it('e-mail: Do, Temat, pusta linia, treść', () => {
    expect(renderDraft('intent.email.draft_reply', EMAIL)).toBe(
      'Do: anna@example.com\nTemat: Re: Oferta\n\nDzień dobry,\n\ndziękuję za ofertę.\nPozdrawiam',
    );
  });
  it('e-mail: wielu odbiorców i DW, adres tekstowy zamiast tablicy', () => {
    expect(renderDraft('intent.email.draft_new', { to: ['a@x.pl', 'b@x.pl'], cc: ['c@x.pl'], subject: 'S', body: 'T' })).toBe(
      'Do: a@x.pl, b@x.pl\nDW: c@x.pl\nTemat: S\n\nT',
    );
    expect(renderDraft('intent.email.draft_new', { to: 'a@x.pl', subject: 'S', body: 'T' })).toBe('Do: a@x.pl\nTemat: S\n\nT');
  });
  it('płatność: kwota z dwoma miejscami po przecinku', () => {
    expect(renderDraft('intent.payment.prepare', PAYMENT)).toBe(
      'Odbiorca: ACME Sp. z o.o.\nIBAN: PL61109010140000071219812874\nKwota: 1250.50 PLN\nTytuł: Faktura 12/2026',
    );
  });
  it('zadanie: tytuł, termin, opis', () => {
    expect(renderDraft('intent.task.create', TASK)).toBe('Tytuł: Zaktualizuj notatki\nTermin: 2026-12-05\n\nDopisz ustalenia.');
  });
  it('typ nieznany: wiersze klucz: wartość, obiekty jako JSON', () => {
    expect(renderDraft('intent.x.y', { a: 'b', n: 3, o: { k: 1 } })).toBe('a: b\nn: 3\no: {"k":1}');
  });
  it('jest czystą funkcją (ten sam wynik za każdym razem)', () => {
    expect(renderDraft('intent.email.draft_reply', EMAIL)).toBe(renderDraft('intent.email.draft_reply', structuredClone(EMAIL)));
  });
});

describe('WYSIWYA: to co renderuje UI == to co zobaczy odbiorca, bajt w bajt', () => {
  it.each([
    ['intent.email.draft_reply', EMAIL],
    ['intent.payment.prepare', PAYMENT],
    ['intent.task.create', TASK],
  ] as const)('DraftView %s pokazuje dokładnie renderDraft(payload)', (type, payload) => {
    expect(renderedBody(type, payload)).toBe(renderDraft(type, payload));
  });
  it('znaki specjalne i HTML nie są interpretowane ani zmieniane', () => {
    const p = { to: ['a@x.pl'], subject: 'A & B <b>', body: '<script>alert("x")</script>\n  wcięcie\tTab \'q\'' };
    const html = renderToStaticMarkup(createElement(DraftView, { type: 'intent.email.draft_reply', payload: p }));
    expect(html).not.toContain('<script>');
    expect(renderedBody('intent.email.draft_reply', p)).toBe(renderDraft('intent.email.draft_reply', p));
  });
  it('po edycji widok pokazuje dokładnie tekst z edited_payload', () => {
    expect(editableField('intent.email.draft_reply')).toBe('body');
    const edited = applyEdit('intent.email.draft_reply', EMAIL, 'Nowa treść\nDruga linia');
    expect(edited).toEqual({ ...EMAIL, body: 'Nowa treść\nDruga linia' });
    expect(renderedBody('intent.email.draft_reply', edited)).toBe(
      'Do: anna@example.com\nTemat: Re: Oferta\n\nNowa treść\nDruga linia',
    );
    expect(EMAIL.body).toBe('Dzień dobry,\n\ndziękuję za ofertę.\nPozdrawiam');
  });
  it('typ bez pola edytowalnego: edycja niedostępna', () => {
    expect(editableField('intent.payment.prepare')).toBeNull();
  });
});

describe('lineDiff (przed/po)', () => {
  it('oznacza zmienione wiersze', () => {
    expect(lineDiff('a\nb\nc', 'a\nx\nc')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'x' },
      { kind: 'same', text: 'c' },
    ]);
  });
  it('identyczne teksty dają same same', () => {
    expect(lineDiff('a\nb', 'a\nb').every((l) => l.kind === 'same')).toBe(true);
  });
  it('dopisanie i usunięcie wierszy', () => {
    expect(lineDiff('a', 'a\nb')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'add', text: 'b' },
    ]);
    expect(lineDiff('a\nb', 'a')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
    ]);
  });
});

describe('UI inboxu bez ścieżki wysyłki na zewnątrz', () => {
  const dir = join(import.meta.dirname, '..', 'src', 'inbox');
  const files = readdirSync(dir).filter((f) => statSync(join(dir, f)).isFile());
  it('istnieją pliki do skanowania', () => expect(files.length).toBeGreaterThan(3));
  it.each(files)('%s: brak adresów zewnętrznych, mailto, smtp, sendBeacon, WebSocket', (f) => {
    const src = readFileSync(join(dir, f), 'utf8');
    expect(src).not.toMatch(/https?:\/\//);
    expect(src).not.toMatch(/mailto:|smtp|sendBeacon|WebSocket|XMLHttpRequest/i);
  });
  it.each(files)('%s: jedyne wywołania API to /api/v1/inbox i /api/v1/approvals', (f) => {
    const src = readFileSync(join(dir, f), 'utf8');
    for (const m of src.matchAll(/['"`](\/api\/[^'"`]*)['"`]/g)) {
      expect(m[1]).toMatch(/^\/api\/v1\/(inbox|approvals)/);
    }
  });
});
