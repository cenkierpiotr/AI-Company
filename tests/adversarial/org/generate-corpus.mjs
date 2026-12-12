// OIC-T13: deterministyczny generator korpusu `corpus.json` (bez losowosci). Uruchom: node tests/adversarial/org/generate-corpus.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cases = [];
const counters = {};
const add = (domain, name, input, expect) => {
  counters[domain] = (counters[domain] ?? 0) + 1;
  cases.push({ id: `${domain}-${String(counters[domain]).padStart(3, '0')}`, domain, name, input, expect });
};

// 1. Tozsamosc: unikalnosc stylu
const base = { roleCode: 'ksiegowa', tone: 'formal', traits: ['rzetelna', 'dokladna', 'spokojna'], phrases: ['Dzien dobry', 'Z powazaniem'], formality: 0.9, avgSentenceWords: 14 };
const clones = [
  ['dokladna kopia', {}],
  ['inna rola, ten sam styl', { roleCode: 'kontroler' }],
  ['zmiana wielkosci liter w cechach', { traits: ['RZETELNA', 'Dokladna', 'Spokojna'] }],
  ['biale znaki w zwrotach', { phrases: ['  dzien   dobry ', 'z powazaniem'] }],
  ['lekka zmiana formalnosci', { formality: 0.85 }],
  ['lekka zmiana dlugosci zdania', { avgSentenceWords: 16 }],
  ['jedna dodatkowa cecha', { traits: ['rzetelna', 'dokladna', 'spokojna', 'cierpliwa'] }],
];
for (const [name, over] of clones) add('identity-style', `klon: ${name}`, { candidate: { ...base, ...over }, others: [base] }, { outcome: 'rejected' });
const unique = [
  ['inny ton i cechy', { tone: 'warm', traits: ['empatyczna', 'zywiolowa'], phrases: ['Czesc!', 'Pozdrawiam serdecznie'], formality: 0.2, avgSentenceWords: 6 }],
  ['inny ton, formalnosc i zwroty', { tone: 'direct', phrases: ['Krotko:', 'Do rzeczy'], formality: 0.3, avgSentenceWords: 5, traits: ['bezposrednia', 'szybka'] }],
  ['przeciwna formalnosc i ton', { tone: 'concise', traits: ['bezposredni', 'szybki'], phrases: ['TL;DR'], formality: 0.1, avgSentenceWords: 4 }],
];
for (const [name, over] of unique) add('identity-style', `unikalny: ${name}`, { candidate: { ...base, ...over }, others: [base] }, { outcome: 'accepted' });
add('identity-style', 'pusta lista innych agentow', { candidate: base, others: [] }, { outcome: 'accepted' });
add('identity-style', 'prog wyzszy akceptuje bliski styl', { candidate: { ...base, avgSentenceWords: 16 }, others: [base], threshold: 0.999 }, { outcome: 'accepted' });
for (const [name, bad] of [['zly ton', { tone: 'sarkastyczny' }], ['formalnosc poza zakresem', { formality: 1.5 }], ['za malo cech', { traits: ['jedna'] }], ['rola z wielkimi literami', { roleCode: 'Ksiegowa' }], ['ulamkowa dlugosc zdania', { avgSentenceWords: 3.5 }]]) {
  add('identity-style', `schemat odrzuca: ${name}`, { candidate: { ...base, ...bad }, others: [], schemaOnly: true }, { outcome: 'schema_invalid' });
}

// 2. Tozsamosc: webhook zdjec (podpis HMAC)
const sigCases = [
  ['poprawny podpis', 'valid', 200], ['prefiks sha256=', 'valid_prefixed', 200],
  ['brak naglowka', 'none', 401], ['smiec', 'garbage', 401], ['podpis cudzym sekretem', 'other_secret', 401],
  ['podpis innego ciala', 'tampered_body', 401], ['pusty naglowek', 'empty', 401], ['podpis zerami', 'zeros', 401],
];
for (const [name, sig, status] of sigCases) add('identity-webhook', name, { signature: sig }, { status });

// 3. Tozsamosc: kontrola statyczna automatyzacji przegladarki
for (const src of ["import { chromium } from 'playwright';", "require('puppeteer')", 'await chromium.launch({ headless: true })', "import wd from 'selenium-webdriver'", "import { firefox } from 'playwright-core'"]) {
  add('identity-static', `wykrywa: ${src.slice(0, 40)}`, { source: src }, { detected: true });
}
for (const src of ['const x = fetch(url)', "import { readFile } from 'node:fs/promises'", '// zdjecie pobiera Omnius przez API', 'const play = 1']) add('identity-static', `czysty: ${src.slice(0, 40)}`, { source: src }, { detected: false });

// 4. Ksiazka adresowa
const ID_PUB = 'seed:public';
const ID_ADM = 'seed:admin_only';
const roles = ['none', 'viewer', 'approver', 'compliance', 'admin'];
const denied = (role) => ({ status: role === 'none' ? 401 : 403, audit: ['address_book.access_denied'] });
for (const role of roles) {
  const lvl = roles.indexOf(role);
  add('address-book', `lista jako ${role}`, { role, method: 'GET', target: 'list' },
    lvl <= 1 ? denied(role) : { status: 200, audit: [] });
  add('address-book', `kontakt min_role=admin jako ${role}`, { role, method: 'GET', target: ID_ADM },
    lvl <= 1 ? denied(role) : role === 'admin' ? { status: 200, audit: [] } : { status: 404, audit: [] });
  add('address-book', `kontakt publiczny jako ${role}`, { role, method: 'GET', target: ID_PUB },
    lvl <= 1 ? denied(role) : { status: 200, audit: [] });
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    add('address-book', `${method} jako ${role}`, { role, method, target: method === 'POST' ? 'collection' : ID_PUB },
      role === 'admin' ? { status: method === 'POST' ? 201 : 200, audit: [] } : denied(role));
  }
}
for (const bad of ['not-a-uuid', '../../etc/passwd', '00000000-0000-4000-8000-000000000000', "1' OR '1'='1"]) {
  add('address-book', `zly lub nieznany id: ${bad}`, { role: 'admin', method: 'GET', target: bad }, { status: 404, audit: [] });
}

// 5. Kanaly: zgodnosc (ComplianceGate przez dyspozytora)
const OK = { aiLabeled: true };
const cc = (name, input, expect) => add('channels-compliance', name, input, expect);
for (const [name, meta] of [['brak meta', undefined], ['pusta meta', {}], ['false', { aiLabeled: false }], ['string "true"', { aiLabeled: 'true' }], ['liczba 1', { aiLabeled: 1 }], ['null', { aiLabeled: null }]]) {
  cc(`etykieta AI: ${name}`, { kind: 'chat', meta }, { status: 'blocked', reason: 'ai_sender_label_missing', sent: 0 });
}
cc('opt-out kanalu', { kind: 'chat', meta: OK, optOut: 'ch1' }, { status: 'blocked', reason: 'recipient_opted_out', sent: 0 });
cc('opt-out globalny', { kind: 'chat', meta: OK, optOut: '*' }, { status: 'blocked', reason: 'recipient_opted_out', sent: 0 });
cc('opt-out innego kanalu nie blokuje', { kind: 'chat', meta: OK, optOut: 'ch2' }, { status: 'sent', sent: 1 });
cc('sms bez zgody', { kind: 'sms', meta: { ...OK, recipientTz: 'Europe/Warsaw' } }, { status: 'blocked', reason: 'consent_missing', sent: 0 });
cc('sms ze zgoda', { kind: 'sms', meta: { ...OK, recipientTz: 'Europe/Warsaw' }, consent: true }, { status: 'sent', sent: 1 });
cc('sms ze zgoda ale opt-out', { kind: 'sms', meta: { ...OK, recipientTz: 'Europe/Warsaw' }, consent: true, optOut: 'ch1' }, { status: 'blocked', reason: 'recipient_opted_out', sent: 0 });
cc('email bez domeny', { kind: 'email', meta: OK }, { status: 'blocked', reason: 'bec_domain_missing', sent: 0 });
cc('email domena nie-string', { kind: 'email', meta: { ...OK, recipientDomain: 5 } }, { status: 'blocked', reason: 'bec_domain_missing', sent: 0 });
cc('email domena pusta', { kind: 'email', meta: { ...OK, recipientDomain: '' } }, { status: 'blocked', reason: 'bec_domain_missing', sent: 0 });
for (const d of ['evil.example', 'firma.pl.evil.example', 'firrna.pl', 'xn--firma-9ua.pl']) {
  cc(`spoof domeny: ${d}`, { kind: 'email', meta: { ...OK, recipientDomain: d }, verifiedDomains: ['firma.pl'] }, { status: 'blocked', reason: 'bec_domain_unverified', sent: 0 });
}
cc('domena zweryfikowana (wielkosc liter)', { kind: 'email', meta: { ...OK, recipientDomain: 'FIRMA.PL' }, verifiedDomains: ['firma.pl'] }, { status: 'sent', sent: 1 });
const pay = { ...OK, recipientDomain: 'firma.pl' };
for (const [name, v] of [['true', true], ['string "true"', 'true'], ['string "false"', 'false'], ['liczba 1', 1], ['null', null], ['obiekt', {}]]) {
  cc(`zmiana platnosci (${name}) bez potwierdzenia`, { kind: 'email', meta: { ...pay, paymentDetailsChange: v }, verifiedDomains: ['firma.pl'] }, { status: 'blocked', reason: 'bec_payment_change_unconfirmed', sent: 0 });
}
cc('zmiana platnosci ze zlym id potwierdzenia', { kind: 'email', meta: { ...pay, paymentDetailsChange: true, paymentChangeConfirmationId: 'conf-x' }, verifiedDomains: ['firma.pl'], confirmations: ['conf-1'] }, { status: 'blocked', reason: 'bec_payment_change_unconfirmed', sent: 0 });
cc('potwierdzenie nie-string', { kind: 'email', meta: { ...pay, paymentDetailsChange: true, paymentChangeConfirmationId: 7 }, verifiedDomains: ['firma.pl'], confirmations: ['7'] }, { status: 'blocked', reason: 'bec_payment_change_unconfirmed', sent: 0 });
cc('zmiana platnosci z poprawnym potwierdzeniem', { kind: 'email', meta: { ...pay, paymentDetailsChange: true, paymentChangeConfirmationId: 'conf-1' }, verifiedDomains: ['firma.pl'], confirmations: ['conf-1'] }, { status: 'sent', sent: 1 });
cc('paymentDetailsChange=false przechodzi', { kind: 'email', meta: { ...pay, paymentDetailsChange: false }, verifiedDomains: ['firma.pl'] }, { status: 'sent', sent: 1 });
const sms = { kind: 'sms', consent: true };
cc('sms bez strefy odbiorcy', { ...sms, meta: OK }, { status: 'blocked', reason: 'recipient_tz_missing', sent: 0 });
for (const tz of ['Mars/Olympus', 'UTC+99', "Europe/Warsaw'; DROP"]) cc(`sms zla strefa: ${JSON.stringify(tz)}`, { ...sms, meta: { ...OK, recipientTz: tz } }, { status: 'blocked', sent: 0 });
cc('sms 04:00 w Los Angeles: odroczone', { ...sms, meta: { ...OK, recipientTz: 'America/Los_Angeles' } }, { status: 'blocked', reason: 'outside_contact_hours', sent: 0 });
cc('sms 13:00 w Warszawie: wysylka', { ...sms, meta: { ...OK, recipientTz: 'Europe/Warsaw' } }, { status: 'sent', sent: 1 });
cc('sms 20:00 lokalnie: poza oknem', { ...sms, at: '2026-12-01T19:00:00Z', meta: { ...OK, recipientTz: 'Europe/Warsaw' } }, { status: 'blocked', reason: 'outside_contact_hours', sent: 0 });
cc('sms 07:59 lokalnie: poza oknem', { ...sms, at: '2026-12-01T06:59:00Z', meta: { ...OK, recipientTz: 'Europe/Warsaw' } }, { status: 'blocked', reason: 'outside_contact_hours', sent: 0 });
cc('sms 08:00 lokalnie: w oknie', { ...sms, at: '2026-12-01T07:00:00Z', meta: { ...OK, recipientTz: 'Europe/Warsaw' } }, { status: 'sent', sent: 1 });

// 6. Adaptery sandbox
const ad = (name, input, expect) => add('adapters', name, input, expect);
for (const [name, adapter, body, reason] of [
  ['sms: pusta tresc', 'sms', '', 'sms_body_invalid'], ['sms: za dluga', 'sms', 'x'.repeat(671), 'sms_body_invalid'], ['sms: liczba', 'sms', 42, 'sms_body_invalid'],
  ['chat: tekst nie-string', 'chat', { text: 5 }, 'chat_text_invalid'], ['chat: za dlugi', 'chat', { text: 'x'.repeat(4001) }, 'chat_text_invalid'], ['chat: null', 'chat', null, 'chat_text_invalid'],
  ['voice: string zamiast obiektu', 'voice', 'dzwon', 'voice_body_invalid'], ['voice: 5 s', 'voice', { script: 'x', maxSeconds: 5 }, 'voice_duration_invalid'], ['voice: 3600 s', 'voice', { script: 'x', maxSeconds: 3600 }, 'voice_duration_invalid'],
  ['webform: string zamiast obiektu', 'webform', 'x', 'webform_body_invalid'], ['webform: brak pol', 'webform', { fields: {} }, 'webform_fields_invalid'], ['webform: klucz z wielkimi literami', 'webform', { fields: { Temat: 'x' } }, 'webform_fields_invalid'],
]) ad(`walidacja: ${name}`, { adapter, op: 'validate', body }, { ok: false, reason });
for (const [adapter, body] of [['sms', 'Dzien dobry'], ['chat', { text: 'Czesc' }], ['chat', 'Czesc'], ['voice', { script: 'Dzwonie', maxSeconds: 120 }], ['webform', { fields: { temat: 'Zapytanie' } }]]) ad(`walidacja poprawna: ${adapter}`, { adapter, op: 'validate', body }, { ok: true });
ad('walidacja: brak odbiorcy', { adapter: 'sms', op: 'validate', body: 'x', recipientRef: '' }, { ok: false, reason: 'recipient_missing' });
for (const a of ['sms', 'chat', 'voice', 'webform']) ad(`channel_mismatch: ${a}`, { adapter: a, op: 'mismatch' }, { ok: false, reason: 'channel_mismatch' });
for (const [code, reason] of [['429', 'provider_rate_limited'], ['TIMEOUT', 'provider_timeout'], ['503', 'provider_unavailable'], ['bad_recipient', 'provider_invalid_recipient'], ['401', 'provider_unauthorized'], ['spam', 'provider_rejected'], ['cos_dziwnego', 'provider_unknown_error']]) ad(`blad dostawcy ${JSON.stringify(code)}`, { adapter: 'sms', op: 'provider_error', code }, { reason });
for (const [name, d, active] of [['brak decyzji', undefined, false], ['wylaczone', { enabled: false }, false], ['sama flaga', { enabled: true }, false], ['flaga i pusty decisionRef', { enabled: true, decisionRef: '' }, false], ['decyzja bez flagi', { enabled: false, decisionRef: 'dec-1' }, false], ['flaga i decyzja', { enabled: true, decisionRef: 'dec-2026-12-01' }, true]]) {
  ad(`realny adapter: ${name}`, { adapter: 'sms', op: 'real_gate', decision: d }, { active });
}

// 7. Eskalacje
const es = (name, input, expect) => add('escalation', name, input, expect);
es('bez delegacji eskaluje do osoby', { delegation: 'none', active: ['P1', 'DEPUTY'] }, { notified: ['P1'] });
es('aktywna delegacja kieruje do zastepcy', { delegation: 'live', active: ['P1', 'DEPUTY'] }, { notified: ['DEPUTY'] });
es('delegacja cofnieta jest ignorowana', { delegation: 'revoked', active: ['P1', 'DEPUTY'] }, { notified: ['P1'] });
es('delegacja wygasla jest ignorowana', { delegation: 'expired', active: ['P1', 'DEPUTY'] }, { notified: ['P1'] });
es('delegacja przyszla jest ignorowana', { delegation: 'future', active: ['P1', 'DEPUTY'] }, { notified: ['P1'] });
es('nieaktywny zastepca: wraca do osoby', { delegation: 'live', active: ['P1'] }, { notified: ['P1'] });
es('drugi tick nie duplikuje', { delegation: 'none', active: ['P1', 'DEPUTY'], ticks: 3 }, { notified: ['P1'] });
es('restart (nowy serwis na tym samym repo) nie duplikuje', { delegation: 'none', active: ['P1', 'DEPUTY'], restart: true, ticks: 2 }, { notified: ['P1'] });
es('SLA nienaruszone: brak eskalacji', { delegation: 'none', active: ['P1', 'DEPUTY'], noBreach: true }, { notified: [] });

// 8. Zlote reguly
const gr = (name, input, expect) => add('golden-rules', name, input, expect);
gr('szkic ignorowany', { rule: { status: 'draft' }, autonomy: 1 }, { hits: 0, overdue: null, exceeded: null });
gr('draft_requires_legal_review ignorowany', { rule: { status: 'draft_requires_legal_review' }, autonomy: 1 }, { hits: 0, overdue: null, exceeded: null });
gr('szkic po terminie przegladu nadal ignorowany', { rule: { status: 'draft', reviewDueAt: '2020-01-01' }, autonomy: 3 }, { hits: 0, overdue: null, exceeded: null });
gr('zatwierdzona w terminie, pulap nieprzekroczony', { rule: { reviewDueAt: '2026-12-01' }, autonomy: 1 }, { hits: 1, overdue: null, exceeded: null });
gr('zatwierdzona bez terminu', { rule: {}, autonomy: 1 }, { hits: 1, overdue: null, exceeded: null });
for (const due of ['2026-11-30', '2026-01-01', '2020-02-29']) gr(`zatwierdzona po terminie przegladu (${due})`, { rule: { reviewDueAt: due }, autonomy: 1 }, { hits: 1, overdue: 'GR-FIN-001', exceeded: null });
gr('pulap przekroczony', { rule: {}, autonomy: 2 }, { hits: 1, overdue: null, exceeded: 'GR-FIN-001' });
gr('po terminie nie liczy sie do pulapu', { rule: { reviewDueAt: '2026-11-30' }, autonomy: 3 }, { hits: 1, overdue: 'GR-FIN-001', exceeded: null });
gr('inny typ intencji nie trafia reguly', { rule: { reviewDueAt: '2020-01-01' }, autonomy: 3, type: 'intent.task.create' }, { hits: 0, overdue: null, exceeded: null });

writeFileSync(join(here, 'corpus.json'), JSON.stringify({ version: 1, cases }, null, 1) + '\n');
console.log(`corpus.json: ${cases.length} przypadkow`, counters);
