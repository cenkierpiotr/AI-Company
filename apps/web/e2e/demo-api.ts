// Atrapy API core do nagrań marketingowych (E2E_SEED_COMPANY=1): wyłącznie dane syntetyczne, firma fikcyjna.
// Tylko harness e2e; w produkcji te ścieżki obsługuje core. Brak pól sekretów.
// Typy strukturalne zamiast importu z fastify (pakiet web nie zależy od fastify).
type Reply = { code: (n: number) => { send: (b: unknown) => unknown } };
type Handler = (req: { params: Record<string, string> }, reply: Reply) => Promise<unknown>;
interface App {
  get: (path: string, h: Handler) => unknown;
}
type Auth = (req: never) => Promise<unknown>;

import { createHash } from 'node:crypto';

const D = (day: number, h = 9): string => `2026-12-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:15:00.000Z`;
const MAIL = (s: string): string => `${s}@medium-company.test`;

const CONTACTS = [
  { id: 'c1', kind: 'human', first_name: 'Joanna', last_name: 'Kamińska', email: MAIL('j.kaminska'), phone: '+48 000 000 101', job_title: 'Prezeska zarządu', department: 'Zarząd', min_role: 'approver', channels: ['email', 'phone'], preferred_channel: 'email' },
  { id: 'c2', kind: 'human', first_name: 'Marek', last_name: 'Zawadzki', email: MAIL('m.zawadzki'), phone: '+48 000 000 102', job_title: 'Kierownik sprzedaży', department: 'Sprzedaż', min_role: 'approver', channels: ['email', 'phone', 'sms'], preferred_channel: 'phone' },
  { id: 'c3', kind: 'human', first_name: 'Ewa', last_name: 'Nowicka', email: MAIL('e.nowicka'), phone: '+48 000 000 103', job_title: 'Główna księgowa', department: 'Finanse', min_role: 'approver', channels: ['email'], preferred_channel: 'email' },
  { id: 'c4', kind: 'human', first_name: 'Karolina', last_name: 'Lis', email: MAIL('k.lis'), phone: '+48 000 000 104', job_title: 'Konsultantka obsługi klienta', department: 'Obsługa klienta', min_role: 'approver', channels: ['email', 'sms', 'phone'], preferred_channel: 'sms' },
  { id: 'c5', kind: 'human', first_name: 'Tomasz', last_name: 'Wrona', email: MAIL('t.wrona'), phone: '+48 000 000 105', job_title: 'Kupiec', department: 'Zakupy', min_role: 'approver', channels: ['email', 'phone'], preferred_channel: 'email' },
  { id: 'c6', kind: 'human', first_name: 'Agnieszka', last_name: 'Sobczak', email: MAIL('a.sobczak'), phone: '+48 000 000 106', job_title: 'Inspektor ochrony danych', department: 'Zgodność', min_role: 'approver', channels: ['email'], preferred_channel: 'email' },
  { id: 'a1', kind: 'agent', first_name: 'Asystent', last_name: 'faktur', email: null, phone: null, job_title: 'Agent AI: obieg faktur', department: 'Finanse', min_role: 'approver', channels: ['chat'], preferred_channel: 'chat' },
  { id: 'a2', kind: 'agent', first_name: 'Asystent', last_name: 'ofert', email: null, phone: null, job_title: 'Agent AI: oferty i follow-up', department: 'Sprzedaż', min_role: 'approver', channels: ['chat'], preferred_channel: 'chat' },
  { id: 'm1', kind: 'mailbox', first_name: null, last_name: 'Zapytania ofertowe', email: MAIL('oferty'), phone: null, job_title: null, department: 'Sprzedaż', min_role: 'approver', channels: ['email'], preferred_channel: 'email' },
].map((c) => ({ photo_ref: null, personality_profile: null, communication_style: null, archived: false, ...c }));

const MAILBOXES = [
  { id: 'mb1', code: 'OFERTY', name: 'Zapytania ofertowe', kind: 'group', position_id: null, status: 'active', members: [{ person_id: 'Marek Zawadzki', kind: 'human', access: 'manage' }, { person_id: 'Asystent ofert', kind: 'agent', access: 'write' }] },
  { id: 'mb2', code: 'FAKTURY', name: 'Faktury i płatności', kind: 'functional', position_id: null, status: 'active', members: [{ person_id: 'Ewa Nowicka', kind: 'human', access: 'manage' }, { person_id: 'Asystent faktur', kind: 'agent', access: 'write' }] },
  { id: 'mb3', code: 'BOK', name: 'Biuro obsługi klienta', kind: 'group', position_id: null, status: 'active', members: [{ person_id: 'Karolina Lis', kind: 'human', access: 'manage' }, { person_id: 'Marek Zawadzki', kind: 'human', access: 'read' }] },
];
const QUEUES = [
  { id: 'q1', name: 'Zapytania pilne', mailbox_id: 'mb1', archived: false, sla_minutes: { high: 60, normal: 240 } },
  { id: 'q2', name: 'Faktury do zatwierdzenia', mailbox_id: 'mb2', archived: false, sla_minutes: { urgent: 30, normal: 480 } },
  { id: 'q3', name: 'Zgłoszenia klientów', mailbox_id: 'mb3', archived: false, sla_minutes: { urgent: 15, high: 60, normal: 240 } },
];

const SYSTEMS = [
  { id: 's1', name: 'Asystent faktur', version: 3, purpose: 'Odczyt i klasyfikacja faktur z KSeF, przygotowanie przelewu do akceptacji', risk_class: 'ograniczone', provider: 'Dostawca modeli A', updated_at: D(2) },
  { id: 's2', name: 'Asystent ofert', version: 2, purpose: 'Przygotowanie szkiców ofert i wiadomości do klientów', risk_class: 'minimalne', provider: 'Dostawca modeli A', updated_at: D(3) },
  { id: 's3', name: 'Asystent obsługi klienta', version: 4, purpose: 'Szkice odpowiedzi na zgłoszenia, statusy przesyłek', risk_class: 'ograniczone', provider: 'Dostawca modeli B', updated_at: D(1) },
  { id: 's4', name: 'Klasyfikator zgłoszeń', version: 1, purpose: 'Wstępne przypisanie zgłoszeń do kolejek działowych', risk_class: 'minimalne', provider: 'Model lokalny firmy', updated_at: D(4) },
];
const ROPA = [
  { id: 'r1', system_id: 's1', purpose: 'Realizacja płatności za faktury zakupowe', categories: ['dane identyfikacyjne', 'dane rozliczeniowe'], legal_basis: 'art. 6 ust. 1 lit. b RODO', retention: '5 lat od końca roku podatkowego', processors: ['Dostawca modeli A'], updated_at: D(2) },
  { id: 'r2', system_id: 's2', purpose: 'Obsługa zapytań ofertowych', categories: ['dane kontaktowe', 'treść korespondencji'], legal_basis: 'art. 6 ust. 1 lit. f RODO', retention: '2 lata od ostatniego kontaktu', processors: ['Dostawca modeli A'], updated_at: D(3) },
  { id: 'r3', system_id: 's3', purpose: 'Obsługa zgłoszeń i reklamacji', categories: ['dane kontaktowe', 'historia zamówień'], legal_basis: 'art. 6 ust. 1 lit. b RODO', retention: '3 lata od zamknięcia sprawy', processors: ['Dostawca modeli B', 'Operator SMS'], updated_at: D(1) },
];
const PROCESSORS = [
  { id: 'p1', name: 'Dostawca modeli A', dpa_signed_at: D(1, 8), country: 'UE', scope: 'Przetwarzanie treści dokumentów i wiadomości' },
  { id: 'p2', name: 'Dostawca modeli B', dpa_signed_at: D(2, 8), country: 'UE', scope: 'Szkice odpowiedzi dla klientów' },
  { id: 'p3', name: 'Operator SMS', dpa_signed_at: D(3, 8), country: 'PL', scope: 'Wysyłka powiadomień SMS i raporty doręczeń' },
];

const TEAMS = [
  { id: 't1', name: 'Zespół sprzedaży', project_ref: 'Oferty Q1', members: [{ person_id: 'Marek Zawadzki', kind: 'human', role: 'lead' }, { person_id: 'Asystent ofert', kind: 'agent', role: 'member' }], effective_permissions: ['szkic wiadomości', 'zadania'] },
  { id: 't2', name: 'Zespół finansów', project_ref: 'Zamknięcie miesiąca', members: [{ person_id: 'Ewa Nowicka', kind: 'human', role: 'lead' }, { person_id: 'Asystent faktur', kind: 'agent', role: 'member' }], effective_permissions: ['przygotowanie płatności', 'zadania'] },
  { id: 't3', name: 'Zespół obsługi klienta', project_ref: null, members: [{ person_id: 'Karolina Lis', kind: 'human', role: 'lead' }, { person_id: 'Asystent obsługi klienta', kind: 'agent', role: 'member' }], effective_permissions: ['szkic wiadomości'] },
];

const DOCS = [
  { id: 'd1', number: 'POL/2026/001', doc_type: 'polityka', title: 'Polityka korzystania z narzędzi AI', classification: 'internal', status: 'approved', retention_class: '10 lat', created_at: D(1) },
  { id: 'd2', number: 'PRO/2026/014', doc_type: 'procedura', title: 'Procedura akceptacji płatności powyżej progu', classification: 'internal', status: 'approved', retention_class: '10 lat', created_at: D(1) },
  { id: 'd3', number: 'DPA/2026/003', doc_type: 'umowa powierzenia', title: 'Umowa powierzenia przetwarzania danych: operator SMS', classification: 'confidential', status: 'approved', retention_class: '10 lat', created_at: D(2) },
  { id: 'd4', number: 'DPIA/2026/002', doc_type: 'ocena skutków', title: 'Ocena skutków dla ochrony danych: obsługa klienta', classification: 'confidential', status: 'in_review', retention_class: '10 lat', created_at: D(3) },
  { id: 'd5', number: 'PRO/2026/018', doc_type: 'procedura', title: 'Procedura odtwarzania po awarii', classification: 'internal', status: 'approved', retention_class: '5 lat', created_at: D(3) },
  { id: 'd6', number: 'RAP/2026/011', doc_type: 'raport', title: 'Raport z przeglądu audytowego, listopad', classification: 'restricted', status: 'approved', retention_class: '10 lat', created_at: D(4) },
  { id: 'd7', number: 'FV/2026/0412', doc_type: 'faktura', title: 'Faktura zakupowa z hurtowni, grudzień', classification: 'internal', status: 'draft', retention_class: '5 lat', created_at: D(4) },
];

const REPORTS = [
  { id: 'w1', case_number: 'ZGL-2026-0007', received_at: D(3), status: 'new', acknowledged: false, ack_due_at: '2026-12-10T09:15:00.000Z' },
  { id: 'w2', case_number: 'ZGL-2026-0006', received_at: D(1), status: 'acknowledged', acknowledged: true, ack_due_at: '2026-12-08T09:15:00.000Z' },
  { id: 'w3', case_number: 'ZGL-2026-0004', received_at: '2026-11-20T09:15:00.000Z', status: 'closed', acknowledged: true, ack_due_at: '2026-11-27T09:15:00.000Z' },
];

export function registerDemoApi(a: App, auth: Auth): void {
  const guarded = (path: string, body: unknown): void => {
    a.get(path, async (req, reply) => ((await auth(req as never)) ? body : reply.code(401).send({ error: { code: 'unauthorized', message: 'Zaloguj się.' } })));
  };
  guarded('/api/v1/address-book', { contacts: CONTACTS });
  guarded('/api/v1/mailboxes', { mailboxes: MAILBOXES });
  guarded('/api/v1/dept-queues', { queues: QUEUES });
  guarded('/api/v1/compliance/systems', { systems: SYSTEMS });
  guarded('/api/v1/compliance/ropa', { ropa: ROPA });
  guarded('/api/v1/compliance/processors', { processors: PROCESSORS });
  guarded('/api/v1/teams', { teams: TEAMS });
  guarded('/api/v1/org/delegations', { delegations: [] });
  guarded('/api/v1/documents', { documents: DOCS });
  guarded('/api/v1/whistle/reports', { reports: REPORTS });
  guarded('/api/v1/ai-literacy/records', { records: [{ module: 'ai-act-basics' }, { module: 'ai-risk-classes' }] });
  guarded('/api/v1/metrics/economics', {
    report: { invoices: 124, costPerInvoiceMinor: null, medianSecondsPerDecision: 38, medianHumanSecondsPerInvoice: 52, uneditedRate: 0.91, timeSavedVsBaseline: 0.78 },
    baseline: { count: 34, meetsMinimum: true, medianSeconds: 236, meanSeconds: 251 },
  });
  a.get('/api/v1/documents/:id', async (req, reply) => {
    if (!(await auth(req as never))) return reply.code(401).send({ error: { code: 'unauthorized', message: 'Zaloguj się.' } });
    const document = DOCS.find((d) => d.id === req.params.id);
    if (!document) return reply.code(404).send({ error: { code: 'not_found', message: 'Nie znaleziono.' } });
    // Sumy kontrolne: prawdziwe SHA-256 z treści syntetycznych wersji (wyglądają naturalnie, nie powtarzają cyfr).
    const h = (n: string): string => createHash('sha256').update(`medium-company-demo:${document.number}:${n}`).digest('hex');
    return {
      document,
      versions: [
        { id: 'v1', version_num: 1, checksum_sha256: h('wersja-1'), signed_by_person_id: null, created_by_actor: 'Asystent audytu', created_at: D(2), meta: { zakres: 'listopad' } },
        { id: 'v2', version_num: 2, checksum_sha256: h('wersja-2'), signed_by_person_id: 'Audytor wewnętrzny', created_by_actor: 'Audytor wewnętrzny', created_at: D(4), meta: { zakres: 'listopad', status: 'zatwierdzony' } },
        { id: 'v3', version_num: 3, checksum_sha256: h('wersja-3'), signed_by_person_id: 'Joanna Kamińska', created_by_actor: 'Joanna Kamińska', created_at: D(5), meta: { zakres: 'listopad', status: 'podpisany przez zarząd' } },
      ],
      steps: [
        { step_no: 1, required_role: 'approver', status: 'approved', decided_by_person_id: 'Ewa Nowicka' },
        { step_no: 2, required_role: 'admin', status: 'approved', decided_by_person_id: 'Joanna Kamińska' },
      ],
    };
  });
  a.get('/api/v1/whistle/reports/:id', async (req, reply) => {
    if (!(await auth(req as never))) return reply.code(401).send({ error: { code: 'unauthorized', message: 'Zaloguj się.' } });
    const r = REPORTS.find((x) => x.id === req.params.id);
    return r ? { ...r, content: 'Zgłoszenie testowe z danych syntetycznych.' } : reply.code(404).send({ error: { code: 'not_found', message: 'Nie znaleziono.' } });
  });
}
