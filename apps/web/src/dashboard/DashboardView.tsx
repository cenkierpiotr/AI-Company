import { AgentAvatar, Badge, EmptyState, GuideBubble, LevelBar } from '../ui/components';
import { CountUp } from '../ui/CountUp';
import { identityOf } from '../ui/agent-identity';
import { intentLabel } from '../ui/labels';
import { AchievementGrid } from '../ui/Achievements';
import { GameLive } from '../ui/GameLive';
import { achievements, companyLevel, nextStep, officeAgents, OFFICE_ZONES, timeAgo, ZONE_ROLE, zoneOfIntent, STATUS_LABEL } from '../ui/model';
import { ZONE_PL, economicsLines, kpiTiles, shortAgent, type DashboardDto } from './model';

function Empty({ children }: { children: string }) {
  return (
    <p className="muted dash-empty" data-testid="dash-empty">
      {children}
    </p>
  );
}

function kpiNumber(d: DashboardDto, key: string): number | null {
  if (key === 'revenue') return d.kpi.revenue_minor === null ? null : d.kpi.revenue_minor / 100;
  if (key === 'humans') return d.kpi.human_employees;
  if (key === 'agents') return d.kpi.ai_agents;
  return d.kpi.waiting_count;
}

const money = (n: number): string => `${n.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł`;

export function KpiBar({ data }: { data: DashboardDto }) {
  return (
    <ul className="dash-kpis ui-grid ui-grid-4 ui-stagger" aria-label="Wskaźniki firmy" role="list">
      {kpiTiles(data).map((t) => {
        const n = kpiNumber(data, t.key);
        return (
          <li key={t.key} className="dash-kpi ui-card ui-stat" data-testid={`kpi-${t.key}`} data-empty={t.empty ? 'true' : 'false'} data-tone={t.key === 'waiting' && data.kpi.waiting_count > 0 ? 'warn' : undefined}>
            <span className="dash-kpi-label ui-label">{t.label}</span>
            <strong className="dash-kpi-value ui-stat-value" data-empty={t.empty ? 'true' : undefined}>
              {n === null ? t.value : <CountUp value={n} format={t.key === 'revenue' ? money : undefined} />}
            </strong>
            <span className="muted dash-kpi-note ui-stat-note">{t.note}</span>
            {t.key === 'revenue' && t.empty ? <a className="ui-btn" data-variant="ghost" href="/ustawienia">Podłącz księgowość</a> : null}
          </li>
        );
      })}
    </ul>
  );
}

export function WaitingPanel({ data }: { data: DashboardDto }) {
  const w = data.waiting;
  return (
    <section aria-labelledby="dash-waiting" className="dash-card ui-card">
      <div className="ui-card-h">
        <h2 id="dash-waiting">Czeka na Twoją zgodę</h2>
        {w.items.length > 0 ? <Badge tone="warn">{w.items.length}</Badge> : null}
      </div>
      {w.items.length === 0 ? (
        <>
          <EmptyState kind="check" text="Wszystko rozstrzygnięte. Gdy agent przygotuje szkic wymagający zgody, pojawi się tutaj." />
          <Empty>Skrzynka decyzji jest pusta.</Empty>
        </>
      ) : (
        <>
          <p className="muted">
            {Object.entries(w.by_zone)
              .map(([z, n]) => `${ZONE_PL[z] ?? z}: ${n}`)
              .join(', ')}
          </p>
          <ul className="dash-list ui-list dash-wait">
            {w.items.slice(0, 6).map((i) => (
              <li key={i.id} data-zone={i.zone}>
                {i.agent_id ? <AgentAvatar id={i.agent_id} name={shortAgent(i.agent_id)} size="md" /> : null}
                <span className="dash-wait-t">
                  <strong>{intentLabel(i.type)}</strong>
                  <span className="muted">
                    {i.agent_id ? identityOf(i.agent_id, { name: shortAgent(i.agent_id) }).displayName : 'Agent'}, {timeAgo(i.created_at)}
                  </span>
                </span>
                <span className="ui-zone" data-zone={i.zone}>
                  {ZONE_PL[i.zone] ?? i.zone}
                </span>
                <a className="ui-btn" data-variant="ghost" href="/inbox" aria-label={`Sprawdź: ${intentLabel(i.type)}`}>Sprawdź</a>
              </li>
            ))}
          </ul>
          {w.items.length > 6 ? <p className="muted">i {w.items.length - 6} kolejnych w skrzynce</p> : null}
          <a className="ui-btn" href="/inbox">Otwórz skrzynkę decyzji</a>
        </>
      )}
    </section>
  );
}

export function BrainPanel({ data }: { data: DashboardDto }) {
  const r = data.ai_ceo;
  return (
    <section aria-labelledby="dash-brain" className="dash-card ui-card">
      <h2 id="dash-brain">Mózg firmy: AI CEO</h2>
      {r ? (
        <div data-testid="ceo-reco">
          <h3>{r.title}</h3>
          <p>{r.body}</p>
          <p className="muted">Źródła: {r.sources.join(', ')}</p>
          <p className="muted">Założenia: {r.assumptions.join('; ')}</p>
        </div>
      ) : (
        <>
          <EmptyState kind="ceo" text="AI CEO jeszcze nic nie rekomenduje. Rekomendacje dotyczą wyłącznie zasobów agentów i zawsze mają źródła oraz założenia." />
          <Empty>Brak aktualnej rekomendacji AI CEO.</Empty>
        </>
      )}
    </section>
  );
}

export function AgentsPanel({ data }: { data: DashboardDto }) {
  const agents = officeAgents(data);
  return (
    <section aria-labelledby="dash-agents" className="dash-card ui-card dash-span">
      <div className="ui-card-h">
        <h2 id="dash-agents">Zespół AI</h2>
        <a href="/ai-hr">Zatrudnij agenta</a>
      </div>
      {agents.length === 0 ? (
        <>
          <EmptyState kind="team" text="Twój zespół jest jeszcze pusty. Agenci pojawią się po złożeniu pierwszej pozycji do skrzynki decyzji." action={{ href: '/ai-hr', label: 'Zatrudnij pierwszego agenta' }} />
          <Empty>Brak aktywnych agentów.</Empty>
        </>
      ) : (
        <ul className="dash-team ui-stagger">
          {agents.map((a) => {
            const idn = identityOf(a.id, { name: shortAgent(a.id) });
            return (
              <li key={a.id} className="dash-agent" data-status={a.status}>
                <AgentAvatar id={a.id} name={idn.displayName} size="lg" status={a.status} gender={idn.gender} />
                <strong>{idn.displayName}</strong>
                <span className="muted">{ZONE_ROLE[a.zone][idn.gender === 'K' ? 'f' : 'm']}</span>
                <span className="dash-agent-stat">
                  {a.pending > 0 ? `${a.pending} czeka na Twoją zgodę` : STATUS_LABEL[a.status]}
                  <span className="muted">, rozstrzygnięte: {a.decided}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function DepartmentsPanel({ data }: { data: DashboardDto }) {
  const agents = officeAgents(data);
  return (
    <section aria-labelledby="dash-depts" className="dash-card ui-card">
      <div className="ui-card-h">
        <h2 id="dash-depts">Działy</h2>
        <a href="/biuro">Zobacz biuro</a>
      </div>
      <ul className="dash-depts dash-depts-v2">
        {OFFICE_ZONES.map((z) => {
          const in_ = agents.filter((a) => a.zone === z.code);
          const pending = in_.reduce((n, a) => n + a.pending, 0);
          const waiting = data.waiting.items.filter((w) => zoneOfIntent(w.type) === z.code).length;
          return (
            <li key={z.code} data-testid={`dept-${z.code}`} className={`dept dept-${z.code}`}>
              <span className="om-code">{z.code}</span>
              <strong>{z.name}</strong>
              <span className="dept-pile" aria-hidden="true">
                {in_.slice(0, 4).map((a) => (
                  <AgentAvatar key={a.id} id={a.id} name="" size="sm" />
                ))}
              </span>
              <span className="muted">
                {in_.length === 0 ? 'brak agentów' : `${in_.length} ${in_.length === 1 ? 'agent' : 'agentów'}`}
                {Math.max(pending, waiting) > 0 ? `, ${Math.max(pending, waiting)} czeka` : ''}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function EconomicsPanelCard({ data }: { data: DashboardDto }) {
  return (
    <section aria-labelledby="dash-econ" className="dash-card ui-card">
      <h2 id="dash-econ">Ekonomia decyzji</h2>
      {data.economics ? (
        <dl data-testid="dash-economics">
          {economicsLines(data.economics).flatMap((r) => [<dt key={`${r.label}-t`}>{r.label}</dt>, <dd key={`${r.label}-d`}>{r.value}</dd>])}
        </dl>
      ) : (
        <>
          <EmptyState kind="chart" text="Liczby pojawią się po pierwszych rozstrzygniętych decyzjach." />
          <Empty>Raport ekonomii jest dostępny dla ról admin i compliance albo nie ma jeszcze danych.</Empty>
        </>
      )}
    </section>
  );
}

export function KnowledgeAndReportPanel({ data }: { data: DashboardDto }) {
  return (
    <section aria-labelledby="dash-morning" className="dash-card ui-card">
      <h2 id="dash-morning">Raport poranny</h2>
      {data.morning_report ? (
        <pre className="draft-body" data-testid="morning-report">
          {data.morning_report.text}
        </pre>
      ) : (
        <>
          <EmptyState kind="report" text="Raport poranny jeszcze się nie pojawił. Powstaje rano, w oknie pracy 06:55-19:00." />
          <Empty>Raport poranny nie został jeszcze wygenerowany (okno 06:55-19:00).</Empty>
        </>
      )}
      <p>
        <a href="/dokumenty">Przeszukaj bazę wiedzy</a>
      </p>
    </section>
  );
}

export function ProgressPanel({ data }: { data: DashboardDto }) {
  const info = companyLevel(data);
  const list = achievements(data);
  return (
    <section aria-labelledby="dash-level" className="dash-card ui-card" data-testid="dash-level" data-active="true">
      <h2 id="dash-level">Poziom firmy</h2>
      <LevelBar info={info} />
      <p className="muted">{info.next === null ? 'Najwyższy poziom.' : `Jeszcze ${info.next - info.xp} XP do poziomu ${info.level + 1}.`}</p>
      <GameLive level={info.level} next={info.next === null ? null : info.level + 1} xp={info.xp} nextXp={info.next} />
      <p className="muted">Odznaki: {list.filter((a) => a.earned).length} z {list.length} (szczegóły niżej).</p>
    </section>
  );
}

export function DashboardView({ data, login }: { data: DashboardDto; login?: string }) {
  const step = nextStep(data);
  const team = officeAgents(data);
  return (
    <div className="dash ui-page" data-testid="dashboard">
      <div className="pg-hero">
        <div className="hero-main ui-card" data-active="true">
          <p className="ui-label">{login ? `Dzień dobry, ${login.split('@')[0]?.replace(/^./, (c) => c.toLocaleUpperCase('pl-PL'))}` : 'Dzień dobry'}</p>
          <GuideBubble title={step.title} text={step.text} action={{ href: step.href, label: step.cta }} />
          {team.length > 0 ? (
            <a className="hero-team" href="/biuro">
              <span className="hero-team-faces">
                {team.slice(0, 7).map((a) => (
                  <AgentAvatar key={a.id} id={a.id} name={identityOf(a.id).displayName} size="md" status={a.status} />
                ))}
              </span>
              <span className="muted">Twój zespół AI: {team.length}</span>
              <span className="sr-only"> Otwórz biuro</span>
            </a>
          ) : null}
        </div>
        <ProgressPanel data={data} />
      </div>
      <KpiBar data={data} />
      <div className="dash-grid ui-grid ui-grid-2 ui-stagger">
        <WaitingPanel data={data} />
        <BrainPanel data={data} />
        <AgentsPanel data={data} />
        <DepartmentsPanel data={data} />
        <EconomicsPanelCard data={data} />
        <KnowledgeAndReportPanel data={data} />
        <section className="dash-card ui-card dash-span" aria-label="Osiągnięcia">
          <AchievementGrid list={achievements(data)} />
        </section>
      </div>
    </div>
  );
}
