import { createError, toHttp, type ActionableError, type Clock } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { InboxStore } from '../inbox/store.js';
import { summarizeBaseline, type BaselineStore } from '../metrics/baseline.js';
import { validateRecommendation, type Recommendation } from '../ai-ceo/recommendation.js';
import { aggregateReport, type EconomicsReport, type ProcessMetricsStore } from '../metrics/process-metrics.js';

// W4: agregat Pulpitu. Tylko dane, które core faktycznie ma. Przychod i naleznosci tylko gdy wpieto zrodlo
// (ksiega, windykacja); raport poranny i rekomendacja AI CEO sa skladane deterministycznie z tych danych.
// Brak zrodla = null (UI pokazuje stan pusty z opisem), zatrudnienie zostaje null (brak zrodla).

/** Opcjonalne zrodla danych Pulpitu; kazde zwraca null gdy modul jest wylaczony lub brak danych. */
export interface DashboardSources {
  /** Przychod (netto, jednostki podstawowe) zaksiegowany w biezacym miesiacu (ksiega). */
  revenueMinor?(period: string): Promise<number | null>;
  /** Otwarte naleznosci (windykacja) na dzien asOf (YYYY-MM-DD). */
  receivables?(asOf: string): Promise<{ openCount: number; openMinor: number; overdueCount: number } | null>;
}

export interface DashboardIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface DashboardRouteDeps {
  inbox: InboxStore;
  metrics?: ProcessMetricsStore;
  baseline?: BaselineStore;
  clock: Clock;
  sources?: DashboardSources;
  authenticate(req: FastifyRequest): Promise<DashboardIdentity | undefined>;
}

export interface DashboardDto {
  generated_at: string;
  kpi: { waiting_count: number; ai_agents: number | null; human_employees: null; revenue_minor: number | null };
  waiting: { items: { id: string; agent_id: string | null; type: string; zone: string; created_at: string }[]; by_zone: Record<string, number> };
  agents: { id: string; pending: number; decided: number; photo_ref: null }[];
  economics: EconomicsReport | null;
  ai_ceo: Recommendation | null;
  morning_report: { date: string; text: string } | null;
}

const SHOWN = 8;

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

export function registerDashboardRoutes(app: FastifyInstance, deps: DashboardRouteDeps): void {
  app.get('/api/v1/dashboard', async (req, reply) => {
    const who = await deps.authenticate(req);
    if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: randomUUID() }));

    // Liczniki z agregatow magazynu (cala skrzynka); lista pozycji to tylko SHOWN najwazniejszych oczekujacych.
    const agg = await deps.inbox.aggregates();
    const top = await deps.inbox.list({ status: 'pending', limit: SHOWN });
    const byZone: Record<string, number> = { ...agg.pendingByZone };

    let economics: EconomicsReport | null = null;
    if ((who.role === 'admin' || who.role === 'compliance') && deps.metrics && deps.baseline) {
      const base = summarizeBaseline(await deps.baseline.list());
      economics = aggregateReport(await deps.metrics.list(), { baselineMedianSeconds: base.medianSeconds });
    }

    const nowIso = deps.clock.now().toISOString();
    const date = nowIso.slice(0, 10);
    const revenue = (await deps.sources?.revenueMinor?.(date.slice(0, 7))) ?? null;
    const recv = (await deps.sources?.receivables?.(date)) ?? null;
    const aiAgents = agg.perAgent.length > 0 ? agg.perAgent.length : null;

    // Raport poranny: tylko fakty z realnych zrodel, bez zmyslania (brak zrodla = brak linijki).
    const lines = [`Decyzje oczekujace: ${agg.pendingTotal}.`];
    if (recv) lines.push(`Otwarte naleznosci: ${recv.openCount} (po terminie: ${recv.overdueCount}).`);
    if (revenue !== null) lines.push(`Przychod w biezacym miesiacu (zaksiegowany): ${revenue} j.p.`);
    const morning = { date, text: lines.join(' ') };

    // AI CEO: rekomendacja tylko o zasobach agentow, ze zrodlami i zalozeniami; walidator odrzuca reszte.
    let aiCeo: Recommendation | null = null;
    if (agg.pendingTotal > 0 && aiAgents !== null) {
      const v = validateRecommendation({
        title: 'Kolejka decyzji wymaga uwagi',
        body: `W kolejce czeka ${agg.pendingTotal} pozycji przy ${aiAgents} agentach zglaszajacych. Rozwaz przeglad priorytetow i limitow agentow o najdluzszej kolejce.`,
        sources: ['inbox: agregat oczekujacych pozycji'],
        assumptions: ['Liczba oczekujacych odzwierciedla biezacy stan skrzynki decyzji.'],
      });
      if (v.ok) aiCeo = v.recommendation;
    }

    const dto: DashboardDto = {
      generated_at: nowIso,
      kpi: { waiting_count: agg.pendingTotal, ai_agents: aiAgents, human_employees: null, revenue_minor: revenue },
      waiting: {
        items: top.map((r) => ({ id: r.id, agent_id: r.agentId, type: r.type, zone: r.zone, created_at: r.createdAt.toISOString() })),
        by_zone: byZone,
      },
      agents: agg.perAgent.map((a) => ({ id: a.agentId, pending: a.pending, decided: a.decided, photo_ref: null })),
      economics,
      ai_ceo: aiCeo,
      morning_report: morning,
    };
    return reply.code(200).send(dto);
  });
}
