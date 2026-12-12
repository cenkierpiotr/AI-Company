import type { LegalBasis } from './consent-gate.js';

// M4-T02: stopka informacyjna art. 14 RODO (dane nie od osoby, ktorej dotycza). Tekst szkicowy, do przegladu prawnika.

export interface Art14Input {
  controllerName: string;
  controllerContact: string;
  sourceDescription: string;
  legalBasis: LegalBasis;
  retentionDays: number;
  unsubscribeUrl: string;
}

function req(v: string, name: string): string {
  const t = v.trim();
  if (t.length === 0) throw new Error(`art14: pusty parametr ${name}`);
  return t;
}

export function buildArt14Footer(i: Art14Input): string {
  const name = req(i.controllerName, 'controllerName');
  const contact = req(i.controllerContact, 'controllerContact');
  const source = req(i.sourceDescription, 'sourceDescription');
  if (!Number.isInteger(i.retentionDays) || i.retentionDays <= 0) throw new Error('art14: retentionDays');
  if (!i.unsubscribeUrl.startsWith('https://')) throw new Error('art14: unsubscribeUrl wymaga https');
  const basis =
    i.legalBasis === 'consent'
      ? 'art. 6 ust. 1 lit. a RODO (zgoda)'
      : 'art. 6 ust. 1 lit. f RODO (prawnie uzasadniony interes administratora)';
  return [
    `Administrator danych: ${name}, kontakt: ${contact}.`,
    `Zrodlo danych: ${source}.`,
    `Podstawa przetwarzania: ${basis}.`,
    `Dane przechowujemy do ${i.retentionDays} dni.`,
    'Przysluguje Ci prawo dostepu, sprostowania, usuniecia, ograniczenia przetwarzania, sprzeciwu oraz skargi do Prezesa UODO.',
    `Aby sie wypisac, kliknij: ${i.unsubscribeUrl} lub odpowiedz STOP.`,
  ].join('\n');
}
