'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { apiFetch } from '../api/client';
import { AgentAvatar, AgentChip } from './components';
import { identityOf } from './agent-identity';
import { Illustration } from './Illustration';
import { OFFICE_ZONES, STATUS_LABEL, ZONE_ROLE, officeZone, type OfficeAgent, type OfficeZone } from './model';
import type { DraftVm } from './hr-model';

const SLOTS = 4;

function Desk({ agent, compact, onOpen }: { agent: OfficeAgent; compact: boolean; onOpen: (a: OfficeAgent) => void }) {
  const idn = identityOf(agent.id);
  const role = ZONE_ROLE[agent.zone][idn.gender === 'K' ? 'f' : 'm'];
  return (
    <li className="om-desk" data-status={agent.status} data-testid="om-desk">
      <button type="button" className="om-desk-btn" onClick={() => onOpen(agent)}>
        <span className="sr-only">Otwórz panel agenta: </span>
        <span className="om-person">
          <AgentAvatar id={agent.id} name={idn.displayName} size="xl" status={agent.status} gender={idn.gender} decorative />
          {agent.pending > 0 ? (
            <span className="om-bubble" role="img" aria-label={`Czeka na Twoją zgodę: ${agent.pending}`}>
              {agent.pending}
            </span>
          ) : null}
        </span>
        <span className="om-top" aria-hidden="true" />
        <span className="om-plate">
          <strong>{idn.displayName}</strong>
          <span className="muted">{role}</span>
          {!compact ? <span className="om-stat">{STATUS_LABEL[agent.status]}, decyzji: {agent.decided}</span> : null}
        </span>
      </button>
    </li>
  );
}

function HireFirst({ zone }: { zone: OfficeZone }) {
  return (
    <li className="om-desk om-free">
      <a href={`/ai-hr?dzial=${zone}`} className="om-hire-first" aria-label="Zatrudnij pierwszego agenta w tym dziale">
        <span className="om-free-plus" aria-hidden="true">+</span>
        <span>Zatrudnij pierwszego agenta</span>
      </a>
    </li>
  );
}

function FreeDesk({ zone }: { zone: OfficeZone }) {
  return (
    <li className="om-desk om-free">
      <a href={`/ai-hr?dzial=${zone}`} className="om-free-link" aria-label="Wolne miejsce: zatrudnij agenta">
        <span className="om-free-plus" aria-hidden="true">+</span>
        <span>Wolne miejsce</span>
      </a>
    </li>
  );
}

/** Panel boczny agenta (szuflada na telefonie): rola, status, przydziel zadanie, wstrzymaj. */
function AgentPanel({ agent, onClose }: { agent: OfficeAgent; onClose: () => void }) {
  const idn = identityOf(agent.id);
  const role = ZONE_ROLE[agent.zone][idn.gender === 'K' ? 'f' : 'm'];
  const [msg, setMsg] = useState<string | undefined>();
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  async function pause() {
    try {
      await apiFetch('/api/v1/admin/kill-switch', { method: 'POST', body: { action: 'engage', scope: 'agent', target_id: agent.id, reason: 'Wstrzymanie agenta przez właściciela' } });
      setMsg('Agent wstrzymany.');
    } catch {
      setMsg('Nie udało się wstrzymać agenta. Spróbuj ponownie.');
    }
  }
  return (
    <aside className="om-panel" role="dialog" aria-label={`Panel agenta ${idn.displayName}`} data-testid="om-panel">
      <button type="button" className="ui-btn" data-variant="ghost" onClick={onClose}>Zamknij</button>
      <AgentChip id={agent.id} name={idn.displayName} size="md" status={agent.status} sub={role} />
      <p className="muted">{STATUS_LABEL[agent.status]}. Rozstrzygnięte decyzje: {agent.decided}. Czeka na Ciebie: {agent.pending}.</p>
      <div className="om-panel-actions">
        <a className="ui-btn" href={`/tasks?agent=${agent.id}`}>Przydziel zadanie</a>
        <a className="ui-btn" data-variant="ghost" href="/inbox">Zobacz sprawy</a>
        <button type="button" className="ui-btn" data-variant="ghost" onClick={() => void pause()}>Wstrzymaj agenta</button>
      </div>
      {msg ? <p role="status">{msg}</p> : null}
    </aside>
  );
}

/** Przycisk: wstrzymaj animacje w biurze (WCAG 2.2.2). */
function PauseAnim() {
  const [paused, setPaused] = useState(false);
  return (
    <button
      type="button"
      className="ui-btn om-pause"
      data-variant="ghost"
      aria-pressed={paused}
      onClick={() => {
        const next = !paused;
        setPaused(next);
        if (next) document.documentElement.setAttribute('data-pause-anim', 'true');
        else document.documentElement.removeAttribute('data-pause-anim');
      }}
    >
      {paused ? 'Wznów animacje' : 'Wstrzymaj animacje'}
    </button>
  );
}

function Room({ code, name, agents, drafts, compact, onOpen }: { code: OfficeZone; name: string; agents: OfficeAgent[]; drafts: DraftVm[]; compact: boolean; onOpen: (a: OfficeAgent) => void }) {
  const free = agents.length === 0 ? 0 : Math.max(0, Math.min(SLOTS, agents.length + 1) - agents.length);
  const pending = agents.reduce((a, x) => a + x.pending, 0);
  return (
    <section className={`om-room om-room-${code}`} aria-labelledby={`zone-${code}`} data-testid={`zone-${code}`}>
      <header className="om-room-h">
        <h2 id={`zone-${code}`}>{name}</h2>
        <span className="ui-badge" data-tone={pending > 0 ? 'warn' : undefined}>
          {agents.length} {agents.length === 1 ? 'agent' : 'agentów'}
          {pending > 0 ? `, ${pending} czeka` : ''}
        </span>
      </header>
      <p className="muted om-area">{ZONE_ROLE[code].area}. Zajęte miejsca: {agents.length} z {Math.max(SLOTS, agents.length)}.</p>
      <ul className="om-floor">
        {agents.map((a) => (
          <Desk key={a.id} agent={a} compact={compact} onOpen={onOpen} />
        ))}
        {agents.length === 0 && drafts.length === 0 ? <HireFirst zone={code} /> : null}
        {Array.from({ length: free }, (_, i) => (
          <FreeDesk key={`f${i}`} zone={code} />
        ))}
      </ul>
      {drafts.length > 0 ? (
        <ul className="om-drafts" aria-label="Role w przygotowaniu">
          {drafts.map((d) => (
            <li key={d.id} className="om-draft">
              <AgentAvatar id={d.id} name={d.personaName || d.title} size="sm" status={d.status === 'hired' ? 'active' : 'idle'} />
              <span>
                {d.title}
                <span className="muted"> ({d.status === 'hired' ? 'zatrudniony' : d.status === 'pending' ? 'czeka na zgodę' : 'szkic'})</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** Mapa biura: cztery działy jako pokoje z biurkami, agenci siedzą przy biurkach, wolne miejsca zapraszają do zatrudnienia. */
export function OfficeMap({ agents, drafts, compact = false, empty }: { agents: OfficeAgent[]; drafts: DraftVm[]; compact?: boolean; empty?: ReactNode }) {
  const none = agents.length === 0 && drafts.length === 0;
  const [open, setOpen] = useState<OfficeAgent | undefined>();
  const waiting = agents.reduce((a, x) => a + x.pending, 0);
  return (
    <div className="om" data-compact={compact ? 'true' : undefined}>
      <div className="om-ceo" data-testid="om-ceo">
        <AgentChip id="ai-ceo" name="Ania" size="md" sub="Dyrektor AI, kieruje działami" />
        <span className="muted">{waiting === 0 ? 'Nic nie czeka na Ciebie.' : `${waiting} ${waiting === 1 ? 'sprawa czeka' : 'spraw czeka'} na Ciebie.`}</span>
        <PauseAnim />
      </div>
      {none && empty ? <div className="om-empty">{empty}</div> : null}
      <div className="om-grid ui-stagger">
        {OFFICE_ZONES.map((z) => (
          <Room key={z.code} code={z.code} name={z.name} agents={agents.filter((a) => a.zone === z.code)} drafts={drafts.filter((d) => zoneMatch(d, z.code))} compact={compact} onOpen={setOpen} />
        ))}
      </div>
      {open ? <AgentPanel agent={open} onClose={() => setOpen(undefined)} /> : null}
    </div>
  );
}

function zoneMatch(d: DraftVm, z: OfficeZone): boolean {
  return officeZone(d.department) === z;
}

export function OfficeEmpty() {
  return (
    <div className="ui-empty">
      <Illustration kind="office" />
      <p>Biuro nie ma jeszcze agentów. Zatrudnij agenta, a zajmie biurko w odpowiednim dziale.</p>
      <a className="ui-btn" href="/ai-hr">
        Zatrudnij agenta
      </a>
    </div>
  );
}
