import { AgentAvatar, AgentChip, BigButton, Card, EmptyState, ProgressBar } from '../ui/components';
import { identityOf } from '../ui/agent-identity';
import { intentLabel, ZONE_LABEL_PL } from '../ui/labels';
import { economicsLines, type DashboardDto } from './model';

const ZONES = ['critical', 'attention', 'routine'] as const;

/** Godzina w strefie Europe/Warsaw (stała, żeby serwer i przeglądarka renderowały to samo). */
function hhmm(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' });
}

/** Data po polsku: "środa, 9 grudnia" (YYYY-MM-DD lub ISO). */
export function dateLong(s: string): string {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T12:00:00Z` : s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Warsaw' });
}

export function ReportView({ data }: { data: DashboardDto | undefined }) {
  const items = data?.waiting?.items ?? [];
  const byZone = data?.waiting?.by_zone ?? {};
  const agents = data?.agents ?? [];
  const waiting = data?.kpi?.waiting_count ?? items.length;
  const decidedTotal = agents.reduce((a, x) => a + x.decided, 0);
  const workers = agents.filter((a) => a.decided > 0 || a.pending > 0);
  const timeline = [...items].sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-6);
  const top = items.slice(0, 3);

  return (
    <div className="ui-grid ui-page rp" data-testid="report">
      <Card title="Podsumowanie nocy" headingId="rep-morning" active={!!data?.morning_report} className="rp-hero">
                {data?.morning_report ? (
          <>
            <p className="ui-label">{dateLong(data.morning_report.date)}</p>
            <pre className="draft-body" data-testid="morning-report">{data.morning_report.text}</pre>
          </>
        ) : (
          <EmptyState kind="report" text="Raport poranny nie został jeszcze wygenerowany (okno 06:55-19:00)." />
        )}
        <div className="rp-score" role="group" aria-label="Podsumowanie nocy">
          <div className="ui-stat">
            <span className="ui-label">Załatwione przez agentów</span>
            <span className="ui-stat-value" aria-live="polite">{decidedTotal}</span>
            <span className="muted rp-cap">{decidedTotal} {decidedTotal === 1 ? 'sprawa załatwiona' : 'spraw załatwionych'} przez agentów</span>
          </div>
          <div className="ui-stat">
            <span className="ui-label">Czeka na Twoje tak</span>
            <span className="ui-stat-value" aria-live="polite">{waiting}</span>
            <span className="muted rp-cap">{waiting} {waiting === 1 ? 'sprawa czeka' : 'spraw czeka'} na Twoją decyzję</span>
          </div>
          {decidedTotal + waiting > 0 ? <ProgressBar value={decidedTotal} max={decidedTotal + waiting} label={`Załatwione ${decidedTotal} z ${decidedTotal + waiting}`} /> : null}
        </div>
      </Card>

      <div className="ui-grid ui-grid-3 ui-stagger rp-trio">
        <Card title="Co wpadło" headingId="rep-in" actions={<span className="ui-label">Przychodzące</span>}>
          <dl className="rp-lines">
            {ZONES.map((z) => (
              <div key={z} className="rp-line" data-zone={z}>
                <dt>{ZONE_LABEL_PL[z]}</dt>
                <dd>{byZone[z] ?? 0}</dd>
              </div>
            ))}
          </dl>
          <p className="rp-foot"><span className="ui-label">Łącznie spraw</span> <strong>{waiting}</strong></p>
        </Card>
        <Card title="Co wyszło" headingId="rep-out" actions={<span className="ui-label">Zrealizowane</span>}>
          {workers.length === 0 ? (
            <p className="muted">Żaden agent nie rozstrzygnął jeszcze pozycji.</p>
          ) : (
            <ul className="rp-people">
              {workers.slice(0, 5).map((a) => (
                <li key={a.id}><AgentChip id={a.id} size="sm" sub={`rozstrzygnięte: ${a.decided}`} /></li>
              ))}
            </ul>
          )}
          <p className="rp-foot"><span className="ui-label">Rozstrzygnięte</span> <strong>{decidedTotal}</strong></p>
        </Card>
        <Card title="Co wymaga Twojego tak" headingId="rep-need" active={top.length > 0} actions={top.length > 0 ? <span className="ui-badge" data-tone="warn">{waiting} {waiting === 1 ? 'decyzja' : 'decyzje'}</span> : undefined}>
          {top.length === 0 ? (
            <p className="muted">Nic nie czeka. Możesz zacząć dzień spokojnie.</p>
          ) : (
            <ul className="rp-need">
              {top.map((i) => (
                <li key={i.id}>
                  {i.agent_id ? <AgentAvatar id={i.agent_id} name={identityOf(i.agent_id).displayName} size="sm" /> : null}
                  <span className="rp-need-t"><strong>{intentLabel(i.type)}</strong><span className="muted">{ZONE_LABEL_PL[i.zone] ?? i.zone}</span></span>
                  <a className="rp-need-a" href="/inbox">Sprawdź</a>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Zgłoszenia w ostatnich 24 h" headingId="rep-timeline" actions={<span className="ui-label">Kto i kiedy poprosił o zgodę</span>}>
        {timeline.length === 0 ? (
          <EmptyState kind="search" text="Brak zgłoszeń agentów do pokazania na osi czasu." />
        ) : (
          <ul className="rp-timeline" aria-label="Zgłoszenia agentów w kolejności czasu">
            {timeline.map((i) => (
              <li key={i.id}>
                <span className="rp-time">{hhmm(i.created_at)}</span>
                {i.agent_id ? <AgentAvatar id={i.agent_id} name={identityOf(i.agent_id).displayName} size="md" /> : <span className="rp-dot" aria-hidden="true" />}
                <strong>{i.agent_id ? identityOf(i.agent_id).displayName : 'Agent'}</strong>
                <a href="/inbox">{intentLabel(i.type)}</a>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {workers.length > 0 ? (
        <Card title="Agenci, którzy pracowali" headingId="rep-workers">
          <ul className="rp-workers">
            {workers.map((a) => (
              <li key={a.id}><AgentChip id={a.id} status={a.pending > 0 ? 'waiting' : 'active'} sub={`${a.decided} rozstrzygniętych, ${a.pending} czeka`} /></li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card title="Ekonomia decyzji" headingId="rep-econ">
        {data?.economics ? (
          <dl className="ui-grid ui-grid-3">
            {economicsLines(data.economics).filter((r) => r.label !== 'Koszt na fakturę').map((r) => (
              <div key={r.label} className="ui-stat">
                <dt className="ui-label">{r.label}</dt>
                <dd className="ui-stat-value">{r.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <EmptyState kind="chart" text="Brak danych ekonomii. Pojawią się po pierwszych rozstrzygniętych decyzjach." />
        )}
      </Card>

      <div className="rp-cta"><BigButton href="/inbox">Przejdź do skrzynki decyzji</BigButton></div>
    </div>
  );
}
