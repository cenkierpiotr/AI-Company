'use client';

import type { InboxDraft } from '@acos/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiRequestError, apiFetch } from '../api/client';
import { buildDecisionBody, formatDecisionTime, type DecisionInput } from './decision';
import { BatchPanel } from './BatchPanel';
import { DiffView } from './DiffView';
import { DraftView } from './DraftView';
import { applyEdit, editableField } from './edit';
import { EffectPreviewPanel } from './EffectPreviewPanel';
import { frictionHint, frictionState, type FrictionDto } from './friction';
import { renderDraft } from './render-draft';
import { approveLabel, effectSentence, humanTitle, sourceRows } from './summary';
import { XP_PER_DECISION, emitXp } from '../ui/xp-events';
import { playSound } from '../ui/sound';
import { AgentChip, Badge, EmptyState, ProgressBar } from '../ui/components';
import { intentLabel } from '../ui/labels';
import { ZoneList, type ListEntry } from './ZoneList';
import { ZONE_LABELS, ZONE_ORDER, effectiveZone, type Zone } from './zones';

interface Row extends ListEntry {
  friction: FrictionDto;
  draft?: InboxDraft;
}

interface ListDto {
  items: { id: string; type: string; zone: Zone; friction: FrictionDto; agent_id?: string | null; created_at?: string }[];
}

const nowMs = (): number => performance.now();

/** Czas na cofniecie decyzji; dopiero po nim decyzja trafia do API. */
export const UNDO_MS = 5000;

interface Pending {
  row: Row;
  body: Record<string, unknown>;
  key: string;
  label: string;
  elapsed: number;
  timer: ReturnType<typeof setTimeout>;
}

type FocusReq = { id: string; mode: 'detail' | 'list' } | undefined;

// Tylko odczyt i decyzja przez /api/v1/inbox oraz /api/v1/approvals; zatwierdzenie szkicu niczego nie wysyła na zewnątrz.
export function InboxBoard() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState('');
  const [message, setMessage] = useState('');
  const [timeText, setTimeText] = useState('');
  const [pendingView, setPendingView] = useState<{ label: string; title: string } | undefined>();
  const pendingRef = useRef<Pending | undefined>(undefined);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [focusReq, setFocusReq] = useState<FocusReq>(undefined);
  const rowsRef = useRef<Row[]>([]);
  const shownAt = useRef(0);
  const [openSections, setOpenSections] = useState<ReadonlySet<string>>(new Set());
  const [reason, setReason] = useState('');
  const [needReason, setNeedReason] = useState(false);
  const [tick, setTick] = useState(0);
  const [initialTotal, setInitialTotal] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await apiFetch<ListDto>('/api/v1/inbox?status=pending');
        // Szkic pobieramy dopiero po wybraniu pozycji: pierwsze GET /draft startuje zegar tarcia po stronie serwera.
        if (!cancelled) setInitialTotal(list.items.length);
        if (!cancelled) {
          const mapped = list.items.map((i): Row => ({ id: i.id, type: i.type, zone: i.zone, friction: i.friction, agentId: i.agent_id ?? undefined, createdAt: i.created_at }));
          setRows(mapped);
          // Desktop: od razu otwieramy pierwsza pozycje (najpierw krytyczne); mobile zostaje przy liscie.
          const first = ZONE_ORDER.flatMap((z) => mapped.filter((r) => r.zone === z))[0];
          if (first && typeof window !== 'undefined' && window.matchMedia?.('(min-width: 769px)').matches) selectRef.current(first.id, 'none');
        }
      } catch (e) {
        if (!cancelled) setMessage(e instanceof ApiRequestError ? `${e.error.message} ${e.error.hint}` : 'Nie udało się wczytać skrzynki.');
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Kolejność nawigacji = kolejność wizualna (strefy efektywne).
  const ordered = useMemo(
    () => ZONE_ORDER.flatMap((z) => rows.filter((r) => effectiveZone(r) === z)),
    [rows],
  );
  const selected = ordered.find((r) => r.id === selectedId);

  void tick;
  const fState = selected ? frictionState(selected.friction, openSections.size, nowMs() - shownAt.current) : undefined;
  const approveBlocked = fState ? !fState.ready : false;

  const selectRef = useRef<(id: string | undefined, focus?: 'detail' | 'list' | 'none') => void>(() => undefined);
  const select = useCallback((id: string | undefined, focus: 'detail' | 'list' | 'none' = 'none') => {
    setSelectedId(id);
    setEditing(false);
    setOpenSections(new Set());
    setReason('');
    setNeedReason(false);
    shownAt.current = nowMs();
    if (!id) return;
    if (focus !== 'none') setFocusReq({ id, mode: focus });
    void apiFetch<InboxDraft>(`/api/v1/inbox/${id}/draft`)
      .then((draft) => setRows((rs) => rs.map((r) => (r.id === id && !r.draft ? { ...r, taint: draft.taint, draft, payload: draft.payload } : r))))
      .catch(() => setMessage('Nie udało się wczytać szkicu.'));
  }, []);
  selectRef.current = select;
  rowsRef.current = rows;

  useEffect(() => {
    if (!focusReq) return;
    if (focusReq.mode === 'detail') headingRef.current?.focus();
    else document.querySelector<HTMLElement>(`[data-item-id="${focusReq.id}"]`)?.focus();
    setFocusReq(undefined);
  }, [focusReq]);

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);

  const toggleSection = useCallback((name: string) => {
    setOpenSections((cur) => {
      const next = new Set(cur);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  // Zapis decyzji do API. Blad przywraca pozycje na liste.
  const commit = useCallback(async (p: Pending) => {
    try {
      await apiFetch(`/api/v1/approvals/${p.row.id}/decision`, { method: 'POST', body: p.body, headers: { 'Idempotency-Key': p.key } });
      setMessage(`Decyzja zapisana: ${p.label}.`);
      setTimeText(formatDecisionTime(p.elapsed));
      emitXp(0, 'sync');
    } catch (e) {
      setRows((rs) => (rs.some((r) => r.id === p.row.id) ? rs : [...rs, p.row]));
      emitXp(-XP_PER_DECISION, 'decision');
      if (e instanceof ApiRequestError && /powód|reason/i.test(`${e.error.message} ${e.error.hint}`)) {
        setNeedReason(true);
        selectRef.current(p.row.id, 'detail');
      }
      setMessage(e instanceof ApiRequestError ? `${e.error.message} ${e.error.hint}` : 'Nie udało się zapisać decyzji.');
      setTimeText('');
    }
  }, []);

  const flushPending = useCallback(() => {
    const p = pendingRef.current;
    if (!p) return;
    clearTimeout(p.timer);
    pendingRef.current = undefined;
    setPendingView(undefined);
    void commit(p);
  }, [commit]);

  const undo = useCallback(() => {
    const p = pendingRef.current;
    if (!p) return;
    clearTimeout(p.timer);
    pendingRef.current = undefined;
    setPendingView(undefined);
    setRows((rs) => (rs.some((r) => r.id === p.row.id) ? rs : [...rs, p.row]));
    emitXp(-XP_PER_DECISION, 'decision');
    setMessage('Cofnięto decyzję. Nic nie zostało zapisane.');
    setTimeText('');
    selectRef.current(p.row.id, 'detail');
  }, []);

  useEffect(() => {
    const onHide = () => flushPending();
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      flushPending();
    };
  }, [flushPending]);

  const decide = useCallback(
    (row: Row, input: DecisionInput, label: string) => {
      flushPending();
      const body = buildDecisionBody(input.kind === 'reject' ? input : { ...input, expandedSections: openSections.size, ...(reason.trim() ? { reason } : {}) });
      const elapsed = nowMs() - shownAt.current;
      const idx = ordered.findIndex((r) => r.id === row.id);
      const next = ordered[idx + 1] ?? ordered[idx - 1];
      const timer = setTimeout(() => flushPending(), UNDO_MS);
      pendingRef.current = { row, body, key: crypto.randomUUID(), label, elapsed, timer };
      setPendingView({ label, title: humanTitle(row.type, row.draft?.payload) });
      setRows((rs) => rs.filter((r) => r.id !== row.id));
      setMessage(`Decyzja: ${label}. Możesz ją cofnąć przez ${UNDO_MS / 1000} s.`);
      setTimeText('');
      emitXp(XP_PER_DECISION, 'decision');
      playSound('decision');
      select(next?.id, 'list');
    },
    [flushPending, ordered, select, openSections, reason],
  );

  const startEdit = useCallback((row: Row) => {
    const f = editableField(row.type);
    if (f === null || !row.draft) return;
    setEditText(String(row.draft?.payload[f] ?? ''));
    setEditing(true);
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      const typing = t?.tagName === 'TEXTAREA' || t?.tagName === 'INPUT';
      if (typing) {
        if (e.key === 'Escape') setEditing(false);
        return;
      }
      // WCAG 2.1.4: bez modyfikatora skroty jednoznakowe by przeszkadzaly; wymagamy Alt.
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const idx = ordered.findIndex((r) => r.id === selectedId);
      const code = e.code;
      if (code === 'KeyJ') select(ordered[Math.min(idx + 1, ordered.length - 1)]?.id, 'detail');
      else if (code === 'KeyK') select(ordered[Math.max(idx - 1, 0)]?.id, 'detail');
      else if (selected && code === 'KeyA' && !approveBlocked) decide(selected, { kind: 'approve' }, 'zatwierdzono');
      else if (selected && code === 'KeyR') decide(selected, { kind: 'reject' }, 'odrzucono');
      else if (selected && code === 'KeyE') startEdit(selected);
      else return;
      e.preventDefault();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ordered, selectedId, selected, select, decide, startEdit, approveBlocked]);

  const field = selected ? editableField(selected.type) : null;
  const edited = selected?.draft && field !== null ? applyEdit(selected.type, selected.draft.payload, editText) : undefined;

  const payload = selected?.draft?.payload;
  const critical = selected ? effectiveZone(selected) === 'critical' : false;

  return (
    <div className="inbox">
      {loaded && initialTotal > 0 ? (
        <div className="inbox-progress ui-card" data-testid="inbox-progress">
          <strong>
            {initialTotal - rows.length} z {initialTotal} załatwione
          </strong>
          <ProgressBar value={initialTotal - rows.length} max={initialTotal} label={`Załatwione decyzje: ${initialTotal - rows.length} z ${initialTotal}`} />
        </div>
      ) : null}
      {loaded && initialTotal > 0 && rows.length === 0 && !pendingView ? (
        <div className="inbox-reward ui-card" data-testid="inbox-reward">
          <Badge earned>Odznaka: Porządek</Badge>
          <EmptyState kind="inbox" text="Wszystko załatwione. Skrzynka jest czysta, dobra robota." action={{ href: '/', label: 'Wróć do pulpitu' }} />
        </div>
      ) : null}
      <p className="inbox-tip"><strong>Wskazówka:</strong> sprawdź dane, potem kliknij <strong>Zatwierdź</strong>. Nic nie wychodzi na zewnątrz bez Twojej zgody.</p>
      <p className="muted inbox-keys">Skróty z klawiszem Alt: Alt+J/K wybór, Alt+A zatwierdź, Alt+E edytuj, Alt+R odrzuć. Każdą decyzję możesz cofnąć przez {UNDO_MS / 1000} s.</p>
      <div role="status" aria-live="polite" className="decision-status">
        {message}
        {timeText ? (
          <>
            {' '}
            Czas decyzji: <span data-testid="decision-time">{timeText}</span>
          </>
        ) : null}
      </div>
      {pendingView ? (
        <div className="undo-bar" data-testid="undo-bar" role="group" aria-label="Cofnięcie decyzji">
          <span className="undo-text">
            {pendingView.title}: {pendingView.label}. <strong>+{XP_PER_DECISION} XP</strong>
          </span>
          <button type="button" className="undo-btn" onClick={undo}>Cofnij</button>
          <span className="undo-timer" aria-hidden="true" />
        </div>
      ) : null}
      {!loaded ? <p>Wczytywanie.</p> : null}
      <div className="inbox-layout" data-has-selection={selected ? 'true' : 'false'}>
        <ZoneList items={rows} selectedId={selectedId} onSelect={(id) => select(id, 'detail')} />
        <section className="detail" aria-label="Szczegóły pozycji">
          {selected ? (
            <>
              <button type="button" className="secondary inbox-back" onClick={() => select(undefined)}>Wróć do listy</button>
              <header className="detail-head" data-zone={effectiveZone(selected)}>
                <div className="detail-who">
                  {selected.agentId ? <AgentChip id={selected.agentId} size="lg" sub="Przygotował" /> : null}
                </div>
                <div className="detail-title">
                  <h3 ref={headingRef} tabIndex={-1}>{humanTitle(selected.type, payload)}</h3>
                  <Badge tone={effectiveZone(selected) === 'critical' ? 'danger' : effectiveZone(selected) === 'attention' ? 'warn' : undefined}>{ZONE_LABELS[effectiveZone(selected)]}</Badge>
                </div>
              </header>
              <h2>Treść, którą zobaczy odbiorca</h2>
              {selected.draft ? (
                <>
                  <DraftView type={selected.type} payload={selected.draft.payload} />
                  <p className="effect-sentence" data-testid="effect-sentence">{effectSentence(selected.type, selected.draft.payload)}</p>
                  {selected.friction.required_sections > 0 ? (
                    <div className="friction" data-testid="friction">
                      <button type="button" className="secondary" aria-expanded={openSections.has('effect')} onClick={() => toggleSection('effect')}>
                        Podgląd skutku
                      </button>{' '}
                      <button type="button" className="secondary" aria-expanded={openSections.has('data')} onClick={() => toggleSection('data')}>
                        Dane źródłowe
                      </button>
                      {openSections.has('effect') ? <EffectPreviewPanel type={selected.type} payload={selected.draft.payload} /> : null}
                      {openSections.has('data') ? (
                        <table className="source-table" data-testid="source-data">
                          <caption className="sr-only">Dane źródłowe pozycji</caption>
                          <tbody>
                            {sourceRows(selected.draft.payload).map((r) => (
                              <tr key={r.label}>
                                <th scope="row">{r.label}</th>
                                <td>{r.value}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : null}
                      {fState && !fState.ready ? <p className="muted" data-testid="friction-hint">{frictionHint(fState)}</p> : null}
                    </div>
                  ) : (
                    <EffectPreviewPanel type={selected.type} payload={selected.draft.payload} />
                  )}
                </>
              ) : (
                <p>Wczytywanie szkicu.</p>
              )}
              {needReason ? (
                <div className="reason">
                  <label htmlFor="burst-reason">Seria zatwierdzeń: krótki powód decyzji</label>
                  <input id="burst-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
              ) : null}
              {editing && edited && selected.draft ? (
                <div className="edit">
                  <label htmlFor="edit-text">Treść szkicu</label>
                  <textarea
                    id="edit-text"
                    rows={8}
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) decide(selected, { kind: 'edit', editedPayload: edited }, 'zatwierdzono z edycją');
                    }}
                  />
                  <DiffView before={renderDraft(selected.type, selected.draft.payload)} after={renderDraft(selected.type, edited)} />
                  <button type="button" onClick={() => decide(selected, { kind: 'edit', editedPayload: edited }, 'zatwierdzono z edycją')}>
                    Zatwierdź z edycją
                  </button>{' '}
                  <button type="button" className="secondary" onClick={() => setEditing(false)}>
                    Anuluj
                  </button>
                </div>
              ) : (
                <div className="actions">
                  <button type="button" className="big-act" data-critical={critical ? 'true' : undefined} disabled={approveBlocked || !selected.draft} onClick={() => decide(selected, { kind: 'approve' }, 'zatwierdzono')}>
                    {approveLabel(selected.type, payload)}
                  </button>{' '}
                  {field !== null ? (
                    <button type="button" className="secondary big-act" onClick={() => startEdit(selected)}>
                      Edytuj
                    </button>
                  ) : null}{' '}
                  <button type="button" className="secondary big-act big-act-reject" onClick={() => decide(selected, { kind: 'reject' }, 'odrzucono')}>
                    Odrzuć
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="detail-empty"><EmptyState kind="inbox" text="Kliknij decyzję po lewej." /></div>
          )}
        </section>
      </div>
      <BatchPanel />
    </div>
  );
}
