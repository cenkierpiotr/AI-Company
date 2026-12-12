import {
  ACCIDENT_MIN_RETENTION_DAYS,
  ACCOUNTING_MIN_RETENTION_DAYS,
  PAYROLL_MIN_RETENTION_DAYS,
} from './retention-minimums.js';

// Rejestr czynnosci przetwarzania w kodzie (art. 30 RODO). Zrodlo prawdy dla docs/compliance/ropa.md
// (generowanego przez renderRopaMarkdown i pilnowanego testem zgodnosci). Wpis = jedna czynnosc.
// Tresc wymaga przegladu prawnika; zmiana wpisu wymaga regeneracji dokumentu.

export interface ProcessingActivity {
  id: string;
  module: string;
  purpose: string;
  legalBasis: string;
  dataSubjects: string[];
  dataCategories: string[];
  recipients: string[];
  retention: string;
  /** Minimalna retencja w dniach, gdy wynika z przepisu; null gdy zalezna od celu. */
  retentionMinDays: number | null;
  securityMeasures: string;
  involvesAi: boolean;
}

const BASE_SECURITY = 'szyfrowanie pol kluczem per osoba (crypto-shredding), separacja skarbca PII, kontrola dostepu RBAC, audyt z lancuchem skrotow';

export const PROCESSING_ACTIVITIES: readonly ProcessingActivity[] = [
  {
    id: 'ROPA-01', module: 'p2p/ingest', purpose: 'Przyjmowanie i ewidencja faktur oraz korespondencji handlowej',
    legalBasis: 'art. 6 ust. 1 lit. b i c RODO (umowa, obowiazek prawny)', dataSubjects: ['kontrahenci', 'przedstawiciele kontrahentow'],
    dataCategories: ['identyfikacyjne (NIP, nazwa)', 'kontaktowe', 'transakcyjne'], recipients: ['hosting', 'dostawca modelu jezykowego (po redakcji PII)', 'KSeF'],
    retention: '5 lat od konca roku podatkowego (+ zapas roku)', retentionMinDays: ACCOUNTING_MIN_RETENTION_DAYS, securityMeasures: BASE_SECURITY, involvesAi: true,
  },
  {
    id: 'ROPA-02', module: 'ledger', purpose: 'Ksiegi rachunkowe i ewidencja ksiegowa (tylko odwolania nieprzejrzyste do kontrahentow)',
    legalBasis: 'art. 6 ust. 1 lit. c RODO (ustawa o rachunkowosci, ordynacja podatkowa)', dataSubjects: ['kontrahenci'],
    dataCategories: ['odwolania nieprzejrzyste partnerRef', 'kwoty'], recipients: ['hosting', 'biuro rachunkowe'],
    retention: '5 lat od konca roku obrotowego (+ zapas roku)', retentionMinDays: ACCOUNTING_MIN_RETENTION_DAYS, securityMeasures: 'niezmiennosc dziennika (triggery, REVOKE), cztery oczy, audyt', involvesAi: false,
  },
  {
    id: 'ROPA-03', module: 'outbound/inbox', purpose: 'Szkice korespondencji przygotowywane przez agentow AI i ich zatwierdzanie przez czlowieka',
    legalBasis: 'art. 6 ust. 1 lit. b i f RODO', dataSubjects: ['adresaci i nadawcy korespondencji'],
    dataCategories: ['identyfikacyjne', 'kontaktowe', 'tresc korespondencji'], recipients: ['hosting', 'dostawca modelu jezykowego (po redakcji PII)', 'dostawca poczty'],
    retention: 'do podjecia decyzji, potem tylko metadane audytowe', retentionMinDays: null, securityMeasures: `${BASE_SECURITY}, etykieta AI (art. 50 AI Act), nadzor czlowieka`, involvesAi: true,
  },
  {
    id: 'ROPA-04', module: 'audit', purpose: 'Dziennik audytu (rozliczalnosc, integralnosc, bezpieczenstwo)',
    legalBasis: 'art. 6 ust. 1 lit. f RODO', dataSubjects: ['operatorzy', 'osoby objete zdarzeniami'],
    dataCategories: ['metadane zdarzen', 'identyfikatory techniczne', 'odwolania pii_ref'], recipients: ['hosting'],
    retention: 'min. 6 miesiecy (AI Act art. 12), docelowo do przedawnienia roszczen', retentionMinDays: 183, securityMeasures: 'append-only w bazie, lancuch skrotow, kotwica WORM', involvesAi: false,
  },
  {
    id: 'ROPA-05', module: 'hr', purpose: 'Rekrutacja: kandydaci i oceny wstepne',
    legalBasis: 'art. 6 ust. 1 lit. b i a RODO, art. 22(1) KP', dataSubjects: ['kandydaci'],
    dataCategories: ['identyfikacyjne', 'kontaktowe', 'CV'], recipients: ['hosting', 'dostawca modelu jezykowego (po redakcji PII)'],
    retention: 'do zakonczenia rekrutacji, najdluzej 180 dni lub do wycofania zgody na przyszle rekrutacje', retentionMinDays: null, securityMeasures: `${BASE_SECURITY}, decyzje o zatrudnieniu tylko czlowiek`, involvesAi: true,
  },
  {
    id: 'ROPA-06', module: 'payroll', purpose: 'Listy plac, ewidencja czasu pracy, rozliczenia skladek i podatku',
    legalBasis: 'art. 6 ust. 1 lit. b i c oraz art. 9 ust. 2 lit. b RODO (KP, ustawa o SUS, ordynacja podatkowa)', dataSubjects: ['pracownicy', 'zleceniobiorcy'],
    dataCategories: ['identyfikacyjne', 'wynagrodzenia', 'czas pracy', 'nieobecnosci'], recipients: ['ZUS', 'urzad skarbowy', 'biuro rachunkowe', 'hosting'],
    retention: '10 lat od konca roku zakonczenia stosunku pracy (+ zapas roku)', retentionMinDays: PAYROLL_MIN_RETENTION_DAYS, securityMeasures: `${BASE_SECURITY}, zatwierdzanie tylko czlowiek`, involvesAi: false,
  },
  {
    id: 'ROPA-07', module: 'crm', purpose: 'Kontakty handlowe i zgody marketingowe',
    legalBasis: 'art. 6 ust. 1 lit. a i f RODO; art. 172 Prawa telekomunikacyjnego', dataSubjects: ['klienci', 'potencjalni klienci'],
    dataCategories: ['identyfikacyjne', 'kontaktowe', 'historia zgod'], recipients: ['hosting', 'dostawca poczty'],
    retention: 'do wycofania zgody lub sprzeciwu; dziennik zgod do przedawnienia roszczen', retentionMinDays: null, securityMeasures: `${BASE_SECURITY}, dziennik zgod append-only`, involvesAi: true,
  },
  {
    id: 'ROPA-08', module: 'leadgen', purpose: 'Pozyskiwanie leadow B2B z publicznych rejestrow',
    legalBasis: 'art. 6 ust. 1 lit. f RODO (zrodlo z jawna podstawa)', dataSubjects: ['przedstawiciele firm'],
    dataCategories: ['firma', 'kontaktowe sluzbowe'], recipients: ['hosting'],
    retention: 'wg zrodla, max 730 dni', retentionMinDays: null, securityMeasures: BASE_SECURITY, involvesAi: true,
  },
  {
    id: 'ROPA-09', module: 'whistleblowing', purpose: 'Przyjmowanie i obsluga zgloszen naruszen (sygnalisci)',
    legalBasis: 'art. 6 ust. 1 lit. c RODO (ustawa o ochronie sygnalistow)', dataSubjects: ['sygnalisci', 'osoby, ktorych dotyczy zgloszenie'],
    dataCategories: ['tresc zgloszenia', 'dane kontaktowe (opcjonalnie)'], recipients: ['hosting'],
    retention: '3 lata po zakonczeniu postepowania (art. 29 ustawy o ochronie sygnalistow)', retentionMinDays: 3 * 365, securityMeasures: 'poufnosc tozsamosci, ograniczony dostep', involvesAi: false,
  },
  {
    id: 'ROPA-10', module: 'bhp-esg', purpose: 'Dokumentacja wypadkowa i szkolenia BHP',
    legalBasis: 'art. 6 ust. 1 lit. c oraz art. 9 ust. 2 lit. b RODO (KP, przepisy BHP)', dataSubjects: ['pracownicy'],
    dataCategories: ['odwolanie person_ref', 'kategoria i ciezkosc zdarzenia'], recipients: ['hosting', 'PIP (na zadanie)'],
    retention: '10 lat (+ zapas roku)', retentionMinDays: ACCIDENT_MIN_RETENTION_DAYS, securityMeasures: BASE_SECURITY, involvesAi: false,
  },
  {
    id: 'ROPA-11', module: 'insurance', purpose: 'Ewidencja polis i szkod',
    legalBasis: 'art. 6 ust. 1 lit. b i f RODO', dataSubjects: ['ubezpieczeni', 'poszkodowani'],
    dataCategories: ['identyfikacyjne', 'dane o szkodzie'], recipients: ['ubezpieczyciel', 'hosting'],
    retention: 'do przedawnienia roszczen (min. 3 lata od wygasniecia polisy)', retentionMinDays: 3 * 365, securityMeasures: BASE_SECURITY, involvesAi: false,
  },
  {
    id: 'ROPA-12', module: 'documents/legal', purpose: 'Umowy, dokumenty i podpisy wewnetrzne',
    legalBasis: 'art. 6 ust. 1 lit. b i f RODO', dataSubjects: ['strony umow', 'podpisujacy'],
    dataCategories: ['identyfikacyjne', 'tresc umow', 'skroty podpisow'], recipients: ['hosting'],
    retention: 'wg klasy retencji dokumentu (umowy: do przedawnienia, ksiegowe: 5 lat)', retentionMinDays: null, securityMeasures: BASE_SECURITY, involvesAi: true,
  },
  {
    id: 'ROPA-13', module: 'agent-identity', purpose: 'Syntetyczne tozsamosci agentow AI (nazwa, wygenerowane zdjecie)',
    legalBasis: 'art. 6 ust. 1 lit. f RODO (brak danych realnych osob; zdjecia syntetyczne z etykieta AI)', dataSubjects: ['brak realnych osob (tozsamosci syntetyczne)'],
    dataCategories: ['obraz syntetyczny', 'nazwa roli'], recipients: ['dostawca generowania obrazow (Omnius)'],
    retention: 'do wycofania agenta', retentionMinDays: null, securityMeasures: 'etykieta AI (metadane, naglowki, UI), kontrola podobienstwa do realnych osob', involvesAi: true,
  },
  {
    id: 'ROPA-14', module: 'webhooks/channels', purpose: 'Wysylka zdarzen do zewnetrznych odbiorcow i kanaly komunikacji (SMS, telefonia)',
    legalBasis: 'art. 6 ust. 1 lit. b i f RODO', dataSubjects: ['odbiorcy zdarzen', 'rozmowcy'],
    dataCategories: ['identyfikatory techniczne', 'tresc zdarzenia', 'numer telefonu'], recipients: ['odbiorcy z allowlisty', 'operator telekomunikacyjny'],
    retention: 'dostawy: 90 dni; dziennik: wg audytu', retentionMinDays: null, securityMeasures: 'allowlista, podpis HMAC, fail-closed, zgody i okna kontaktu', involvesAi: true,
  },
];

const cell = (v: string): string => v.replaceAll('|', '/');

/** Generuje docs/compliance/ropa.md z rejestru. Deterministyczne (bez daty), zeby test zgodnosci byl stabilny. */
export function renderRopaMarkdown(activities: readonly ProcessingActivity[] = PROCESSING_ACTIVITIES): string {
  const out: string[] = [];
  out.push('# Rejestr czynnosci przetwarzania (ROPA, art. 30 RODO)');
  out.push('');
  out.push('Dokument GENEROWANY z `apps/core/src/compliance/processing-registry.ts`. Nie edytuj recznie: zmien rejestr i uruchom `UPDATE_ROPA=1 pnpm test:unit --run apps/core/test/compliance/ropa-sync.test.ts`.');
  out.push('');
  out.push('Administrator: Piotr Cenkier (jednoosobowa dzialalnosc gospodarcza). Status: WYMAGA PRZEGLADU PRAWNIKA przed uznaniem za wiazacy.');
  out.push('');
  out.push('| ID | Modul | Cel | Podstawa prawna | Osoby | Kategorie danych | Odbiorcy | Retencja | AI |');
  out.push('|---|---|---|---|---|---|---|---|---|');
  for (const a of activities) {
    out.push(`| ${a.id} | ${a.module} | ${cell(a.purpose)} | ${cell(a.legalBasis)} | ${cell(a.dataSubjects.join(', '))} | ${cell(a.dataCategories.join(', '))} | ${cell(a.recipients.join(', '))} | ${cell(a.retention)} | ${a.involvesAi ? 'tak' : 'nie'} |`);
  }
  out.push('');
  out.push('## Srodki techniczne i organizacyjne per czynnosc');
  out.push('');
  for (const a of activities) out.push(`- ${a.id}: ${a.securityMeasures}`);
  out.push('');
  out.push('## Uwagi wspolne');
  out.push('');
  out.push('- Prawo do usuniecia (art. 17) realizowane przez crypto-shredding; obowiazek archiwizacji (ksiegi, plac, BHP) przewaza nad zadaniem usuniecia na czas ustawowy, odmowa jest odnotowywana. Podstawy retencji: `docs/compliance/retencja-ustawowa.md`.');
  out.push('- Transfery poza EOG zaleza od dostawcow; wymagane SCC lub decyzja adekwatnosci (rozdzial V RODO).');
  out.push('- Ocena skutkow: `docs/compliance/dpia.md`.');
  out.push('');
  return out.join('\n');
}
