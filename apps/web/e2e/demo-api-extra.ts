// Dodatkowe atrapy API core do galerii i nagrań marketingowych (E2E_SEED_COMPANY=1): wyłącznie dane syntetyczne,
// firma fikcyjna Medium Company, marka AI Company OS. Tylko harness e2e. Bez cen i walut, bez sekretów.
import { createHash } from 'node:crypto';
import { COMPANY_ITEMS } from '../../../scripts/demo/seed-medium-company.ts';

type Reply = { code: (n: number) => { send: (b: unknown) => unknown }; header: (k: string, v: string) => Reply; send: (b: unknown) => unknown };
type Handler = (req: { params: Record<string, string>; body?: unknown }, reply: Reply) => Promise<unknown>;
interface App {
  get: (path: string, h: Handler) => unknown;
  post: (path: string, h: Handler) => unknown;
}
type Auth = (req: never) => Promise<unknown>;

const uuid = (seed: string): string => {
  const h = createHash('sha256').update(`medium-company-demo:${seed}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const D = (day: number, h = 9): string => `2026-12-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:15:00.000Z`;

const AGENTS = [
  { key: 'faktur', pending: 4, decided: 112 },
  { key: 'ofert', pending: 3, decided: 61 },
  { key: 'obslugi', pending: 2, decided: 87 },
  { key: 'windykacji', pending: 3, decided: 24 },
  { key: 'marketingu', pending: 1, decided: 18 },
].map((a) => ({ id: uuid(`agent-${a.key}`), pending: a.pending, decided: a.decided, photo_ref: null }));

const zoneOf = (type: string, taint: string): string => (taint === 'untrusted' ? 'critical' : /payment/.test(type) ? 'attention' : 'routine');
const WAITING = COMPANY_ITEMS.map((r, i) => ({
  id: uuid(`wait-${r.ref}`),
  agent_id: AGENTS[i % AGENTS.length]?.id ?? null,
  type: r.type,
  zone: zoneOf(r.type, r.taint),
  created_at: D(9, 7 + (i % 5)),
}));
const byZone: Record<string, number> = {};
for (const w of WAITING) byZone[w.zone] = (byZone[w.zone] ?? 0) + 1;

const DASHBOARD = {
  generated_at: '2026-12-09T08:00:00.000Z',
  // Przychód i koszt na fakturę celowo bez wartości: Pulpit formatuje kwoty z walutą, a materiały są bez walut.
  kpi: { waiting_count: WAITING.length, ai_agents: AGENTS.length, human_employees: 9, revenue_minor: null },
  waiting: { items: WAITING.slice(0, 8), by_zone: byZone },
  agents: AGENTS,
  economics: { invoices: 124, costPerInvoiceMinor: null, medianSecondsPerDecision: 38, uneditedRate: 0.91, timeSavedVsBaseline: 0.78 },
  ai_ceo: {
    title: 'Rekomendacja AI CEO: skróć kolejkę windykacji',
    body: 'Trzy faktury są przeterminowane powyżej tygodnia. Proponuję zatwierdzić przygotowane monity jeszcze dziś, a ugodę dla najstarszej należności omówić z prezeską. Reszta kolejki ma charakter rutynowy i może zostać zatwierdzona zbiorczo.',
    sources: ['Rejestr należności', 'Skrzynka decyzji', 'Metryki decyzji'],
    assumptions: ['Dane z poranka 9 grudnia', 'Brak nowych płatności od klientów w ostatnich 24 godzinach'],
  },
  morning_report: {
    date: '2026-12-09',
    text: `Dzień dobry. W nocy agenci przygotowali ${WAITING.length} szkiców do Twojej decyzji: płatności z KSeF, monity windykacyjne, oferty i zadania rutynowe. Nic nie zostało wysłane bez zatwierdzenia. Kill-switch wyłączony, budżet AI w normie.`,
  },
};

const PERSONAS = [
  ['Asystent faktur', 'Agent AI: obieg faktur', 'Finanse', 'L2', 'rzeczowy'],
  ['Asystent ofert', 'Agent AI: oferty i follow-up', 'Sprzedaż', 'L2', 'uprzejmy'],
  ['Asystent obsługi klienta', 'Agent AI: szkice odpowiedzi', 'Obsługa klienta', 'L1', 'ciepły'],
  ['Asystent windykacji', 'Agent AI: monity i ugody', 'Finanse', 'L1', 'stanowczy, uprzejmy'],
  ['Asystent marketingu', 'Agent AI: kampanie i treści', 'Marketing', 'L1', 'swobodny'],
  ['Asystent kadr', 'Agent AI: rekrutacja i wdrożenie', 'HR', 'L1', 'ciepły'],
  ['Asystent zakupów', 'Agent AI: zamówienia i oferty dostawców', 'Zakupy', 'L2', 'rzeczowy'],
  ['Asystent audytu', 'Agent AI: dowody i ślad decyzji', 'Audyt', 'L0', 'formalny'],
].map(([name, jobTitle, department, autonomyLevel, tone]) => ({ id: uuid(`persona-${name}`), name, jobTitle, department, autonomyLevel, tone }));

const ROLE_DRAFTS = [
  { id: uuid('draft-kadr'), roleName: 'Asystent rekrutacji', department: 'Kadry', status: 'szkic', persona: 'Asystent kadr', accreditations: 'odczyt ofert pracy, szkice zaproszeń', createdAt: D(1) },
  { id: uuid('draft-obslugi'), roleName: 'Asystent obsługi klienta', department: 'Obsługa klienta', status: 'szkic', persona: 'Asystent obsługi klienta', accreditations: 'odczyt zgłoszeń, szkice odpowiedzi', createdAt: D(1) },
  { id: uuid('draft-windykacji'), roleName: 'Asystent windykacji', department: 'Finanse', status: 'oczekuje na zatwierdzenie', persona: 'Asystent windykacji', accreditations: 'odczyt należności, szkice monitów', createdAt: D(8) },
  { id: uuid('draft-zakupow'), roleName: 'Asystent zakupów', department: 'Zakupy', status: 'zatrudniony', persona: 'Asystent zakupów', accreditations: 'odczyt dostawców, szkice zamówień', createdAt: D(2) },
];

const FEATURES = [
  {
    key: 'auto_accreditation',
    title: 'Auto-akredytacja agentów',
    description: 'Po aktywacji agenta system sam nadaje akredytacje na aktywne skille z jego manifestu (agent klasy critical nigdy). Wyłączone: akredytacje nadaje człowiek ręcznie.',
    fields: [],
    enabled: false,
    config: {},
    updated_at: null,
  },
  {
    key: 'alert_email',
    title: 'Alerty e-mail (Alertmanager)',
    description: 'Wysyłka alertów Prometheusa na adres e-mail. Wyłączone: alerty widoczne tylko w UI.',
    fields: [
      { name: 'address', label: 'Adres odbiorcy i nadawcy', required: true, placeholder: 'alerty@firma.pl' },
      { name: 'smtp_host', label: 'Serwer SMTP (host:port)', required: true, placeholder: 'smtp.example.com:587' },
    ],
    enabled: false,
    config: {},
    updated_at: null,
  },
  {
    key: 'offsite_backup',
    title: 'Kopie off-site (rclone)',
    description: 'Wysyłka zaszyfrowanych kopii zapasowych do zdalnego magazynu. Wyłączone: kopie zostają tylko lokalnie.',
    fields: [{ name: 'remote', label: 'Remote rclone (nazwa:ścieżka)', required: true, placeholder: 'magazyn:kopie' }],
    enabled: false,
    config: {},
    updated_at: null,
  },
];

const OVERDUE = [
  { invoiceId: 'FV/2026/11/0388', customer: 'Odbiorca Przykładowy Sp. z o.o.', dueDate: '2026-11-30', daysOverdue: 9, dunningStage: 'przypomnienie', draftStatus: 'szkic w skrzynce decyzji' },
  { invoiceId: 'FV/2026/11/0391', customer: 'Sklep Przykładowy S.A.', dueDate: '2026-11-18', daysOverdue: 21, dunningStage: 'wezwanie do zapłaty', draftStatus: 'szkic w skrzynce decyzji' },
  { invoiceId: 'FV/2026/10/0342', customer: 'Hotel Przykładowy Sp. z o.o.', dueDate: '2026-10-31', daysOverdue: 39, dunningStage: 'propozycja ugody', draftStatus: 'oczekuje na prezeskę' },
];
const TRIAL = [
  { account: '130', name: 'Rachunek bankowy', side: 'saldo Wn' },
  { account: '201', name: 'Rozrachunki z odbiorcami', side: 'saldo Wn' },
  { account: '202', name: 'Rozrachunki z dostawcami', side: 'saldo Ma' },
  { account: '401', name: 'Zużycie materiałów', side: 'obroty Wn' },
  { account: '700', name: 'Przychody ze sprzedaży', side: 'obroty Ma' },
];
const BUDGET = [
  { costCenter: 'Sprzedaż', status: 'zatwierdzony', utilization: '62%', owner: 'Marek Zawadzki' },
  { costCenter: 'Obsługa klienta', status: 'zatwierdzony', utilization: '48%', owner: 'Karolina Lis' },
  { costCenter: 'Marketing', status: 'do zatwierdzenia', utilization: '31%', owner: 'Joanna Kamińska' },
  { costCenter: 'AI i infrastruktura', status: 'zatwierdzony', utilization: '57%', owner: 'Joanna Kamińska' },
];
const ERP_RUNS = [
  { runId: 'ERP-2026-12-09-01', startedAt: D(9, 5), imported: 218, quarantined: 2, status: 'zakończony' },
  { runId: 'ERP-2026-12-08-01', startedAt: D(8, 5), imported: 203, quarantined: 0, status: 'zakończony' },
];
const ERP_Q = [
  { recordId: 'KH-1042', reason: 'Rozbieżność NIP kontrahenta', source: 'ERP', status: 'czeka na decyzję' },
  { recordId: 'KH-1057', reason: 'Brak terminu płatności', source: 'ERP', status: 'czeka na decyzję' },
];
const KSEF_RUNS = [
  { runId: 'KSEF-2026-12-09-01', sent: 6, accepted: 6, rejected: 0, status: 'przyjęty przez KSeF' },
  { runId: 'KSEF-2026-12-08-01', sent: 4, accepted: 4, rejected: 0, status: 'przyjęty przez KSeF' },
];
const RANKING = [
  { rank: 1, vendor: 'Hurtownia Zielona Dolina', onTime: '96%', quality: '94%' },
  { rank: 2, vendor: 'Drukarnia Nadwiślańska', onTime: '91%', quality: '97%' },
  { rank: 3, vendor: 'Meble Biurowe Północ', onTime: '84%', quality: '90%' },
];
const CRM = [
  { contact: 'Biuro Hotel Przykładowy', segment: 'hotelarstwo', consent: 'sales', lastContact: '2026-12-05' },
  { contact: 'Zakupy Klient Przykładowy', segment: 'biura', consent: 'sales', lastContact: '2026-12-03' },
  { contact: 'Sklep Przykładowy', segment: 'handel', consent: 'marketing, sales', lastContact: '2026-11-28' },
];
const CAMPAIGN = [{ campaign: 'Newsletter grudniowy', sent: 1240, opened: '41%', clicked: '9%', unsubscribed: 3, status: 'wysłana po zgodzie człowieka' }];
const TICKETS = [
  { id: 'ZG-188', subject: 'Status przesyłki zamówienia 188', priority: 'normalny', slaDue: D(10, 12), status: 'szkic odpowiedzi czeka na zgodę' },
  { id: 'ZG-191', subject: 'Termin dostawy zamówienia 191', priority: 'wysoki', slaDue: D(9, 15), status: 'w toku' },
  { id: 'ZG-193', subject: 'Reklamacja uszkodzonej paczki', priority: 'pilny', slaDue: D(9, 11), status: 'przypisane do konsultantki' },
];
const PROJECTS = [
  { id: 'PRJ-014', name: 'Wdrożenie obiegu faktur KSeF', phase: 'realizacja', owner: 'Ewa Nowicka', gate: 'bramka 2 zatwierdzona' },
  { id: 'PRJ-015', name: 'Nowy katalog materiałów biurowych', phase: 'planowanie', owner: 'Marek Zawadzki', gate: 'bramka 1 czeka na zgodę' },
];
const CORRECTIONS = [
  { id: uuid('corr-1'), agent: 'Asystent ofert', field: 'ton wiadomości', before: 'Szanowni Państwo', after: 'Dzień dobry', at: D(7) },
  { id: uuid('corr-2'), agent: 'Asystent faktur', field: 'termin płatności', before: '14 dni', after: '30 dni', at: D(8) },
];
const PROMPTS = [{ id: uuid('prompt-1'), prompt_id: 'asystent-ofert', new_hash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', proposed_by: 'Asystent ofert', status: 'proposed', created_at: D(8) }];

export function registerDemoExtra(a: App, auth: Auth): void {
  const unauth = (reply: Reply): unknown => reply.code(401).send({ error: { code: 'unauthorized', message: 'Zaloguj się.' } });
  const get = (path: string, body: unknown): void => {
    a.get(path, async (req, reply) => ((await auth(req as never)) ? body : unauth(reply)));
  };
  get('/api/v1/tasks', {
    items: AGENTS.slice(0, 5).map((ag, i) => ({
      id: uuid(`task-${i}`),
      agent_id: ag.id ?? null,
      type: ['invoice.review', 'offer.draft', 'email.reply', 'payment.prepare', 'task.new'][i] ?? 'task.new',
      state: i === 0 ? 'running' : 'queued',
      available_at: D(9, 8 + i),
    })),
  });
  // Syntetyczne awatary agentow AI (abstrakcyjne, bez zdjec prawdziwych osob), oznaczone plakietka "AI".
  a.get('/avatars/:file', async (req, reply) => {
    const id = String((req.params as { file: string }).file).replace(/\.svg$/, '');
    let h = 0;
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const hue = h % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${hue},45%,38%)"/><circle cx="32" cy="26" r="11" fill="hsl(${hue},40%,82%)"/><rect x="14" y="42" width="36" height="22" rx="11" fill="hsl(${hue},40%,82%)"/><rect x="38" y="4" width="22" height="14" rx="7" fill="#4f46e5"/><text x="49" y="14.5" font-size="9" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#fff">AI</text></svg>`;
    return reply.header('content-type', 'image/svg+xml').header('cache-control', 'no-store').send(svg);
  });
  const post = (path: string, body: unknown): void => {
    a.post(path, async (req, reply) => ((await auth(req as never)) ? body : unauth(reply)));
  };
  get('/api/v1/dashboard', DASHBOARD);
  get('/api/v1/ai-hr/personas', { ok: true, personas: PERSONAS });
  get('/api/v1/ai-hr/role-drafts', { ok: true, drafts: ROLE_DRAFTS });
  get('/api/settings/features', { features: FEATURES });
  get('/admin/ai-label', { enabled: true });
  get('/admin/approval-policies', {
    policies: (
      [['email_internal', 'auto'], ['email_external', 'require_approval'], ['payment', 'require_approval'], ['tax_filing', 'require_approval'], ['publication', 'auto_notify'], ['contract_legal', 'require_approval'], ['hr_hiring', 'require_approval'], ['data_deletion', 'require_approval'], ['task_ops', 'auto'], ['kb_housekeeping', 'auto']] as const
    ).map(([category, mode], i) => ({ id: `demo-pol-${i}`, scope: 'category', category, agent_id: null, mode, version: 1, enabled: true })),
    default_mode: 'require_approval',
    enforcement: true,
    consents: { payment: false, tax_filing: false },
    limits: [],
  });
  get('/admin/approval-auto-actions', { actions: [] });
  a.post('/admin/approval-policies/simulate', async (req, reply) => {
    if (!(await auth(req as never))) return unauth(reply);
    const c = (req.body as { category?: string } | undefined)?.category ?? '';
    const floors: Record<string, string> = {
      data_deletion: 'usuwanie danych zawsze wymaga zgody człowieka',
      payment: 'płatności wymagają zgody, dopóki właściciel świadomie nie odblokuje automatu',
      tax_filing: 'deklaracje podatkowe wymagają zgody, dopóki właściciel świadomie nie odblokuje automatu',
    };
    const mode = ['email_internal', 'task_ops', 'kb_housekeeping'].includes(c) ? 'auto' : c === 'publication' ? 'auto_notify' : 'require_approval';
    return { mode, floors: floors[c] ? [{ messagePl: floors[c] }] : [] };
  });

  get('/api/v1/collections/overdue', { items: OVERDUE });
  post('/api/v1/ledger/trial', { accounts: TRIAL });
  get('/api/v1/budgeting/report', { budgets: BUDGET });
  get('/api/v1/p2p/erp-import/runs', { runs: ERP_RUNS });
  get('/api/v1/p2p/erp-import/quarantine', { records: ERP_Q });
  get('/api/v1/p2p/ksef-export/runs', { runs: KSEF_RUNS });
  post('/api/v1/procurement/ranking', { ranking: RANKING });
  get('/api/v1/crm/contacts', { contacts: CRM });
  get('/api/v1/marketing/campaigns/:id/metrics', { metrics: CAMPAIGN });
  get('/api/v1/support/tickets', { items: TICKETS });
  get('/api/v1/projects/catalog', { projects: PROJECTS });
  get('/api/v1/eval/corrections', { corrections: CORRECTIONS });
  get('/api/v1/prompt-changes', { changes: PROMPTS });
}
