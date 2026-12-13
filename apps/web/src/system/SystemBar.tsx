'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { SystemClock } from '@acos/contracts';
import { ApiRequestError, apiFetch } from '../api/client';

export interface SystemState {
  outbox: { pending: number; dead: number };
  kill_switch: { active: Array<{ scope: string; target_id: string | null }> };
  night_mode: { enabled: boolean; start: string | null; end: string | null; tz: string | null; active: boolean };
  llm: { daily_limit_per_agent: number; usage_today: Array<{ agent_id: string; calls: number }> };
  breakers: Array<{ name: string; open: boolean }>;
}

const REFRESH_MS = 10_000;
const MAX_BACKOFF_MS = 60_000;
export const REASON_CHIPS = ['Pomyłka', 'Podejrzane działanie', 'Przerwa'] as const;

export type LoadFailure = 'unauthorized' | 'error';

/** 401 oznacza brak logowania; wszystko inne to chwilowy blad, przy ktorym zachowujemy ostatni znany stan. */
export function classifyLoadError(e: unknown): LoadFailure {
  return e instanceof ApiRequestError && e.error.status === 401 ? 'unauthorized' : 'error';
}

export function nextDelay(failures: number): number {
  return Math.min(MAX_BACKOFF_MS, REFRESH_MS * 2 ** Math.max(0, failures));
}

export function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function nightLabel(nm: SystemState['night_mode']): string {
  if (!nm.enabled) return 'Cisza nocna: wyłączona';
  const range = nm.start && nm.end ? ` (${nm.start}-${nm.end})` : '';
  return `Cisza nocna: ${nm.active ? 'trwa teraz' : 'poza godzinami'}${range}`;
}

// Widok prezentacyjny paska stanu (testowalny bez przeglądarki). Jezyk wlasciciela, bez kodow technicznych.
export function SystemBarView({ state, isAdmin, onToggle, stale }: { state: SystemState; isAdmin: boolean; onToggle?: () => void; stale?: string }) {
  const killed = state.kill_switch.active.length > 0;
  const llmTotal = state.llm.usage_today.reduce((a, u) => a + u.calls, 0);
  const openBreakers = state.breakers.filter((b) => b.open).length;
  return (
    <div className="systembar" role="status" aria-live="polite" aria-label="Stan systemu">
      <span className={killed ? 'sb-item sb-bad sb-keep' : 'sb-item sb-ok sb-keep'}>
        <span aria-hidden="true" className="sb-glyph">{killed ? '■' : '●'}</span>
        {killed ? 'Agenci zatrzymani' : 'Agenci pracują'}
      </span>
      {stale ? <span className="sb-item sb-bad sb-keep" data-testid="sb-stale">Dane nieaktualne (ostatni odczyt {stale})</span> : null}
      <span className="sb-item sb-detail">{nightLabel(state.night_mode)}</span>
      <span className={state.outbox.dead > 0 ? 'sb-item sb-bad sb-detail-bad' : 'sb-item sb-detail'}>
        Wiadomości czekające na wysłanie: {state.outbox.pending}, awarie: {state.outbox.dead}
      </span>
      <span className="sb-item sb-detail">Zużycie AI dziś: {llmTotal} zapytań (limit {state.llm.daily_limit_per_agent} na agenta)</span>
      <span className={openBreakers > 0 ? 'sb-item sb-bad sb-detail-bad' : 'sb-item sb-detail'}>
        Zabezpieczenia połączeń: {openBreakers > 0 ? `wstrzymane (${openBreakers})` : 'działają'}
      </span>
      {isAdmin && onToggle ? (
        <button type="button" className={killed ? 'sb-toggle sb-resume' : 'sb-toggle'} onClick={onToggle}>
          <span aria-hidden="true" className="sb-toggle-ico">{killed ? '▶' : '■'}</span>
          <span className="sb-toggle-t">{killed ? 'Wznów' : 'Stop'}</span>
          <span className="sr-only">{killed ? ' Wznów wszystkich agentów' : ' Zatrzymaj wszystkich agentów'}</span>
        </button>
      ) : null}
    </div>
  );
}

export function SystemBar({ isAdmin }: { isAdmin: boolean }) {
  const [state, setState] = useState<SystemState | undefined>();
  const [failure, setFailure] = useState<LoadFailure | undefined>();
  const [lastOk, setLastOk] = useState<number | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [reason, setReason] = useState('');
  const failures = useRef(0);
  const triggerRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const load = useCallback(async () => {
    try {
      setState(await apiFetch<SystemState>('/api/v1/system/state'));
      setLastOk(new SystemClock().nowMs());
      setFailure(undefined);
      failures.current = 0;
    } catch (e) {
      failures.current += 1;
      setFailure(classifyLoadError(e));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (!document.hidden) await load();
      if (alive) timer = setTimeout(() => void tick(), nextDelay(failures.current));
    };
    void tick();
    const onVis = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        void tick();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [load]);

  const close = useCallback(() => {
    setConfirming(false);
    setError(undefined);
    setReason('');
    dialogRef.current?.close();
    triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!confirming || !dlg) return;
    if (!dlg.open) dlg.showModal();
    const onCancel = (ev: Event) => {
      ev.preventDefault();
      close();
    };
    dlg.addEventListener('cancel', onCancel);
    return () => dlg.removeEventListener('cancel', onCancel);
  }, [confirming, close]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = reason.trim();
    const engaged = (state?.kill_switch.active.length ?? 0) > 0;
    try {
      await apiFetch('/api/v1/admin/kill-switch', {
        method: 'POST',
        body: { action: engaged ? 'disengage' : 'engage', scope: 'global', reason: text || (engaged ? 'Wznowienie pracy agentów' : 'Zatrzymanie przez właściciela') },
      });
      close();
      await load();
    } catch {
      setError('Nie udało się zmienić stanu agentów. Spróbuj ponownie.');
    }
  }

  if (!state) {
    return (
      <div className="systembar" role="status" aria-label="Stan systemu">
        {failure === 'unauthorized' ? 'Sesja wygasła. Zaloguj się ponownie.' : failure === 'error' ? 'Brak połączenia ze stanem systemu. Próbujemy ponownie.' : 'Wczytywanie stanu systemu.'}
      </div>
    );
  }
  const engaged = state.kill_switch.active.length > 0;
  const agentCount = state.llm.usage_today.length;
  const stale = failure === 'error' && lastOk ? formatClock(lastOk) : undefined;
  return (
    <>
      <SystemBarView
        state={state}
        isAdmin={isAdmin}
        {...(stale ? { stale } : {})}
        onToggle={() => {
          triggerRef.current = document.activeElement as HTMLElement | null;
          setConfirming(true);
        }}
      />
      {engaged ? (
        <div className="sb-banner" data-testid="kill-banner">
          <span>Wszyscy agenci są zatrzymani. Nic nie zostanie wykonane, dopóki nie wznowisz pracy.</span>
        </div>
      ) : null}
      <dialog ref={dialogRef} className="sb-native" aria-labelledby="sb-title" aria-describedby="sb-desc" role="alertdialog">
        {confirming ? (
          <form onSubmit={(e) => void submit(e)} className={engaged ? 'sb-ok' : 'sb-danger'}>
            <h2 id="sb-title">{engaged ? 'Wznowić pracę agentów?' : 'Zatrzymać wszystkich agentów?'}</h2>
            <p id="sb-desc">
              {engaged
                ? 'Agenci wrócą do pracy. Zmiana jest zapisywana w dzienniku.'
                : `Zatrzymamy ${agentCount > 0 ? `${agentCount} ${agentCount === 1 ? 'agenta' : 'agentów'}` : 'wszystkich agentów'}. Nic nie zostanie wysłane. Wznowisz tym samym przyciskiem.`}
            </p>
            {error ? (
              <p role="alert" className="form-error">
                {error}
              </p>
            ) : null}
            <label htmlFor="sb-reason">Powód (opcjonalnie)</label>
            <input id="sb-reason" name="reason" type="text" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
            <div className="sb-chips" role="group" aria-label="Szybkie powody">
              {REASON_CHIPS.map((c) => (
                <button key={c} type="button" className="sb-chip" aria-pressed={reason === c} onClick={() => setReason(c)}>
                  {c}
                </button>
              ))}
            </div>
            <div className="sb-actions">
              <button type="submit" className={engaged ? '' : 'sb-confirm-danger'}>
                {engaged ? 'Wznów agentów' : 'Zatrzymaj wszystkich'}
              </button>
              <button type="button" className="sb-cancel" onClick={close}>
                Anuluj
              </button>
            </div>
          </form>
        ) : null}
      </dialog>
    </>
  );
}
