'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { BigButton, Card, Skeleton } from './components';
import { buildAnswers, normalizeQuestions, normalizeRecommendation, type RecommendationVm, type WizardQuestionVm } from './small-team-model';
import { useToast } from './Toast';

/** Kreator "Kogo Ci brakuje": 4 pytania tak/nie, rekomendacja obsady i przycisk Zastosuj (polityki akceptacji + szkice zatrudnienia, bez włączania modułów). */
export function SmallTeamWizard() {
  const toast = useToast();
  const [questions, setQuestions] = useState<WizardQuestionVm[] | undefined>();
  const [yes, setYes] = useState<ReadonlySet<string>>(new Set());
  const [rec, setRec] = useState<RecommendationVm | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState(false);

  useEffect(() => {
    apiFetch<unknown>('/api/v1/small-team/questions')
      .then((r) => setQuestions(normalizeQuestions(r)))
      .catch(() => {
        setError('Kreator jest niedostępny. Poproś administratora o włączenie modułu małego zespołu.');
        setQuestions([]);
      });
  }, []);

  const toggle = (id: string) => {
    const next = new Set(yes);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setYes(next);
    setRec(undefined);
    setApplied(false);
  };

  async function recommend() {
    if (!questions) return;
    setBusy(true);
    try {
      setRec(normalizeRecommendation(await apiFetch<unknown>('/api/v1/small-team/recommend', { method: 'POST', body: { answers: buildAnswers(questions, yes) }, csrf: true })));
    } catch {
      toast('Nie udało się przygotować rekomendacji.', 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!questions) return;
    setBusy(true);
    try {
      await apiFetch<unknown>('/api/v1/small-team/apply', { method: 'POST', body: { answers: buildAnswers(questions, yes) }, csrf: true });
      setApplied(true);
      toast('Zastosowano. Szkice zatrudnienia czekają na Twoją decyzję.');
    } catch {
      toast('Nie udało się zastosować (wymagana rola admin i włączony moduł AI HR).', 'danger');
    } finally {
      setBusy(false);
    }
  }

  if (!questions) return <Skeleton lines={4} />;
  return (
    <div className="ui-grid" data-testid="small-team-wizard">
      {error ? <p role="alert" className="form-error">{error}</p> : null}
      <Card title="Kogo Ci brakuje?" headingId="st-h" active>
        <p className="muted">Zaznacz, co Cię przytłacza. Podpowiemy, których pracowników AI warto zatrudnić. Nic nie włączy się samo.</p>
        <fieldset className="field">
          <legend className="sr-only">Pytania kreatora</legend>
          {questions.map((q) => (
            <label key={q.id} className="field">
              <span>
                <input type="checkbox" checked={yes.has(q.id)} onChange={() => toggle(q.id)} /> {q.text}
              </span>
            </label>
          ))}
        </fieldset>
        <div className="hr-nav"><BigButton disabled={busy || questions.length === 0} onClick={() => void recommend()}>Pokaż rekomendację</BigButton></div>
      </Card>
      {rec ? (
        <Card title="Rekomendowana obsada" headingId="st-r">
          {rec.empty ? (
            <p>Na podstawie odpowiedzi nie potrzebujesz teraz dodatkowej obsady.</p>
          ) : (
            <>
              <ul className="hr-can">
                {rec.roles.map((r) => (
                  <li key={r.code}><strong>{r.label}</strong>: {r.duties.join('; ')}</li>
                ))}
              </ul>
              <p className="hr-note">Płatności, usuwanie danych, umowy, podatki i e-podpis zawsze czekają na Twoją zgodę. Zastosowanie przygotuje szkice zatrudnienia i ustawi zasady akceptacji; moduły i działania wykonawcze zostają wyłączone.</p>
              {applied ? (
                <div role="status" aria-live="polite"><p>Gotowe. Szkice ról czekają w AI HR na Twoją decyzję.</p><BigButton href="/ai-hr">Przejdź do AI HR</BigButton></div>
              ) : (
                <div className="hr-nav"><BigButton disabled={busy} onClick={() => void apply()}>Zastosuj</BigButton></div>
              )}
            </>
          )}
        </Card>
      ) : null}
    </div>
  );
}
