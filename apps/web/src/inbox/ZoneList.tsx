import { intentLabel, ZONE_HINT_PL } from '../ui/labels';
import { identityOf } from '../ui/agent-identity';
import { AgentAvatar } from '../ui/components';
import type { FrictionDto } from './friction';
import { humanTitle, summaryLine, timeAgo } from './summary';
import { ZONE_LABELS, ZONE_ORDER, groupByZone, type Taint, type Zone } from './zones';

export interface ListEntry {
  id: string;
  type: string;
  zone: Zone;
  taint?: Taint | undefined;
  friction?: FrictionDto | undefined;
  agentId?: string | undefined;
  agentName?: string | undefined;
  createdAt?: string | undefined;
  /** Tresc szkicu, gdy juz wczytana (lista nie pobiera jej sama, bo pierwszy odczyt szkicu startuje zegar tarcia). */
  payload?: Record<string, unknown> | undefined;
}

export function typeLabel(type: string): string {
  return intentLabel(type);
}

export function ZoneList({ items, selectedId, onSelect }: { items: readonly ListEntry[]; selectedId: string | undefined; onSelect: (id: string) => void }) {
  const groups = groupByZone(items);
  return (
    <div className="zones">
      {ZONE_ORDER.map((z) => (
        <section key={z} className={`zone zone-${z}`} aria-labelledby={`zone-${z}`}>
          <div className="zone-head">
            <h2 id={`zone-${z}`}>{ZONE_LABELS[z]}</h2>
            <span className="zone-count" aria-label={`Pozycje: ${groups[z].length}`}>{groups[z].length}</span>
            <span className="zone-hint muted">{ZONE_HINT_PL[z]}</span>
          </div>
          {groups[z].length === 0 ? (
            <p className="muted zone-none">Brak pozycji.</p>
          ) : (
            <ul>
              {groups[z].map((i) => (
                <li key={i.id}>
                  <button
                    type="button"
                    className="inbox-item"
                    data-testid="inbox-item"
                    data-item-id={i.id}
                    aria-current={i.id === selectedId ? 'true' : undefined}
                    onClick={() => onSelect(i.id)}
                  >
                    {i.agentId ? <AgentAvatar id={i.agentId} name={identityOf(i.agentId, { name: i.agentName ?? null }).displayName} size="md" decorative /> : null}
                    <span className="inbox-item-t">
                      <span className="inbox-item-title">{humanTitle(i.type, i.payload)}</span>
                      {summaryLine(i.type, i.payload) && !/^intent\.payment\./.test(i.type) ? <span className="inbox-item-sum">{summaryLine(i.type, i.payload)}</span> : null}
                      <span className="inbox-item-sub muted">
                        {[typeLabel(i.type), i.agentId ? identityOf(i.agentId, { name: i.agentName ?? null }).displayName : '', timeAgo(i.createdAt)].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    {i.taint === 'untrusted' ? <span className="taint-badge"> (niezaufane źródło)</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
