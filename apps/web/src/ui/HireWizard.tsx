'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { AgentAvatar, AgentChip, Badge, BigButton, Card, EmptyState, Skeleton } from './components';
import { DRAFT_STATUS_PL, normalizeDrafts, normalizePersonas, type DraftVm, type PersonaVm } from './hr-model';
import { useToast } from './Toast';

const STEPS = ['Rola', 'Persona', 'Uprawnienia', 'Podsumowanie'] as const;

/** Uprawnienia jako zdania (zamiast surowych wartości akredytacji). */
export function permissionSentences(acc: readonly string[]): { can: string[]; cannot: string[] } {
  return {
    can: acc.length > 0 ? acc.map((a) => `korzystać z narzędzia: ${a}`) : ['przygotowywać szkice do Twojej oceny'],
    cannot: ['wysyłać cokolwiek na zewnątrz bez Twojej zgody', 'wykonywać działań poza przyznanym zakresem'],
  };
}

const AUTONOMY_PL: Record<string, string> = { L0: 'tylko podpowiada', L1: 'przygotowuje szkice, zawsze pyta', L2: 'działa w rutynie, ważne sprawy zgłasza', L3: 'działa samodzielnie w ustalonym zakresie' };
export const autonomyLabel = (a: string): string => AUTONOMY_PL[a] ?? a;

/** Kreator zatrudnienia agenta AI: 4 kroki. API wymaga osobnej decyzji w Skrzynce (approvalId), więc ostatni krok wysyła wniosek, a zatwierdzenie jest w Skrzynce. */
export function HireWizard() {
  const toast = useToast();
  const [drafts, setDrafts] = useState<DraftVm[] | undefined>();
  const [personas, setPersonas] = useState<PersonaVm[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [step, setStep] = useState(0);
  const [pick, setPick] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [hired, setHired] = useState<{ id: string; name: string } | undefined>();
  const reset = () => { setDone(false); setStep(0); setPick(undefined); setHired(undefined); setDir('back'); };
  const [dir, setDir] = useState<'fwd' | 'back'>('fwd');
  const go = (n: number) => { setDir(n > step ? 'fwd' : 'back'); setStep(n); };

  const load = useCallback(async () => {
    try {
      const [d, p] = await Promise.all([apiFetch<unknown>('/api/v1/ai-hr/role-drafts'), apiFetch<unknown>('/api/v1/ai-hr/personas?limit=24')]);
      setDrafts(normalizeDrafts(d));
      setPersonas(normalizePersonas(p));
      setError(undefined);
    } catch {
      setError('Nie udało się wczytać danych AI HR. Spróbuj ponownie.');
      setDrafts([]);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const hireable = (drafts ?? []).filter((d) => d.status === 'draft');
  const chosen = hireable.find((d) => d.id === pick);
  const personaId = (name: string, fallback: string): string => personas.find((p) => p.name === name)?.id ?? fallback;
  const persona = chosen ? personas.find((p) => p.name === chosen.personaName) : undefined;

  async function request() {
    if (!chosen) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ agent_id?: string } | undefined>(`/api/v1/ai-hr/role-drafts/${chosen.id}/request-hire`, { method: 'POST', body: {}, csrf: true });
      toast('Wniosek wysłany. Zatwierdź go w Skrzynce.');
      setHired({ id: res?.agent_id ?? personaId(chosen.personaName, chosen.id), name: chosen.personaName || chosen.title });
      setDone(true);
      await load();
    } catch {
      toast('Nie udało się wysłać wniosku o zatrudnienie.', 'danger');
    } finally {
      setBusy(false);
    }
  }

  if (!drafts) return <Skeleton lines={4} />;
  const who = chosen ? chosen.personaName || chosen.title : '';
  const whoId = chosen ? personaId(chosen.personaName, chosen.id) : '';
  return (
    <div className="ui-grid hr" data-testid="hire-wizard">
      {error ? <p role="alert" className="form-error">{error}</p> : null}
      <Card title="Zatrudnij agenta AI" headingId="wiz-h" active>
        <ol className="wiz-steps hr-steps" aria-label="Kroki kreatora">
          {STEPS.map((s, i) => (
            <li key={s} aria-current={i === step && !done ? 'step' : undefined} data-done={i < step || done ? 'true' : undefined}>
              <span className="hr-step-n" aria-hidden="true">{i < step || done ? '✓' : i + 1}</span>
              <span>{s}</span>
            </li>
          ))}
        </ol>
        <p className="hr-progress" data-testid="hire-progress">{done ? 'Gotowe' : `Krok ${step + 1} z ${STEPS.length}`}</p>
        <div key={done ? 'done' : step} className="hr-pane" data-dir={dir}>
          {done ? (
            <div className="hr-success" role="status" aria-live="polite" data-testid="hire-success">
              {hired ? <AgentAvatar id={hired.id} name={hired.name} size="xl" eager /> : null}
              <h3>{hired ? `${hired.name} czeka na Twoje tak` : 'Wniosek wysłany'}</h3>
              <p className="muted">Wniosek czeka w Skrzynce na Twoje tak. Dopiero po zatwierdzeniu agent zacznie pracę i pojawi się w biurze.</p>
              <div className="hr-nav"><BigButton href="/inbox">Przejdź do skrzynki</BigButton><BigButton variant="ghost" href="/biuro">Zobacz biuro</BigButton><BigButton variant="ghost" onClick={reset}>Zatrudnij kolejnego</BigButton></div>
            </div>
          ) : error && hireable.length === 0 ? (
            <div className="hr-retry"><p>Nie możemy teraz pokazać ról do zatrudnienia.</p><BigButton onClick={() => void load()}>Spróbuj ponownie</BigButton></div>
          ) : hireable.length === 0 ? (
            <>
              <p className="muted">Opisz, co agent ma robić, a przygotujemy propozycję. Na razie możesz wybrać kandydata z katalogu poniżej.</p>
              <ul className="hr-cands">
                {personas.slice(0, 6).map((p) => (
                  <li key={p.id}><AgentChip id={p.id} name={p.name} size="lg" sub={[p.jobTitle, p.department].filter(Boolean).join(' · ') || undefined} /></li>
                ))}
              </ul>
              <BigButton href="/zespoly">Opisz rolę agenta</BigButton>
            </>
          ) : step === 0 ? (
            <>
              <p className="muted">Wybierz rolę, którą ma pełnić nowy agent.</p>
              <div className="wiz-choices">
                {hireable.map((d) => (
                  <button key={d.id} type="button" className="wiz-choice hr-choice" aria-pressed={pick === d.id} onClick={() => setPick(d.id)}>
                    <AgentAvatar id={personaId(d.personaName, d.id)} name={d.personaName || d.title} size="lg" />
                    <span className="hr-choice-t">
                      <strong>{d.title}</strong>
                      <span className="muted">{d.department || 'bez działu'}</span>
                    </span>
                  </button>
                ))}
              </div>
              <div className="hr-nav"><BigButton disabled={!chosen} onClick={() => go(1)}>Dalej</BigButton></div>
            </>
          ) : step === 1 && chosen ? (
            <>
              <div className="hr-persona">
                <AgentAvatar id={whoId} name={who} size="xl" eager />
                <div>
                  <h3>{chosen.personaName || 'Persona zostanie dobrana'}</h3>
                  <p className="muted">{persona ? `${persona.jobTitle}. Styl: ${persona.tone}. Samodzielność: ${autonomyLabel(persona.autonomy)}.` : 'Brak szczegółów persony w katalogu.'}</p>
                  <Badge earned>Agent AI</Badge>
                </div>
              </div>
              <p className="muted">To tylko podgląd. Portret jest syntetyczny i oznaczony jako AI.</p>
              <div className="hr-nav"><BigButton variant="ghost" onClick={() => go(0)}>Wstecz</BigButton><BigButton onClick={() => go(2)}>Dalej</BigButton></div>
            </>
          ) : step === 2 && chosen ? (
            <>
              <p className="muted">Agent dostanie tylko te uprawnienia. Każde działanie ponad nie wymaga Twojej zgody.</p>
              <p><strong>Może:</strong></p>
              <ul className="hr-can">{permissionSentences(chosen.accreditations).can.map((t) => <li key={t}>{t}</li>)}</ul>
              <p><strong>Nie może:</strong></p>
              <ul className="hr-can">{permissionSentences(chosen.accreditations).cannot.map((t) => <li key={t}>{t}</li>)}</ul>
              <p className="hr-cost muted">Koszt utrzymania: agent pracuje w ramach dziennego limitu zadań ustawionego w systemie. Limit zobaczysz w Ustawieniach.</p>
              <div className="hr-nav"><BigButton variant="ghost" onClick={() => go(1)}>Wstecz</BigButton><BigButton onClick={() => go(3)}>Dalej</BigButton></div>
            </>
          ) : chosen ? (
            <>
              <div className="hr-persona"><AgentChip id={whoId} name={who} size="lg" sub={chosen.department || undefined} /></div>
              <p>Zatrudniasz agenta na rolę <strong>{chosen.title}</strong>. Wniosek trafi do Skrzynki, gdzie jednym kliknięciem go zatwierdzisz.</p>
              <p className="hr-note">Zatrudnienie zawsze wymaga osobnej zgody w Skrzynce (tak wymaga system), więc agent zacznie pracę dopiero po niej.</p>
              <div className="hr-nav"><BigButton variant="ghost" onClick={() => go(2)}>Wstecz</BigButton><BigButton disabled={busy} onClick={() => void request()}>Zatrudnij</BigButton></div>
            </>
          ) : null}
        </div>
      </Card>
      <Card title="Kandydaci" headingId="wiz-cands">
        {personas.length === 0 ? (
          <EmptyState kind="search" text="Katalog person jest pusty albo jeszcze się wczytuje." />
        ) : (
          <ul className="hr-cands ui-stagger">
            {personas.slice(0, 12).map((p) => (
              <li key={p.id}><AgentChip id={p.id} name={p.name} size="lg" sub={[p.jobTitle, p.department].filter(Boolean).join(' · ') || undefined} /></li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Szkice ról" headingId="wiz-list">
        {(drafts ?? []).length === 0 ? (
          <EmptyState kind="report" text="Brak szkiców ról." />
        ) : (
          <ul className="dash-list ui-list hr-drafts">
            {(drafts ?? []).map((d) => (
              <li key={d.id}>
                <AgentAvatar id={personaId(d.personaName, d.id)} name={d.personaName || d.title} size="md" />
                <span className="hr-draft-t"><strong>{d.title}</strong> <span className="muted">{d.department}</span></span>
                <Badge earned={d.status === 'hired'} tone={d.status === 'pending' ? 'warn' : undefined}>{DRAFT_STATUS_PL[d.status]}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
