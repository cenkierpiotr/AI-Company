'use client';

import { useEffect, useState } from 'react';
import { ApiRequestError, apiFetch } from '../api/client';
import { formatDecisionTime } from './decision';
import { formatPercent, type MetricsDto } from './friction';

// Wyłącznie metryki zbiorcze (bez osób): mediana czasu decyzji, odsetek edycji, skuteczność pozycji kontrolnych.
export function MetricsPanel() {
  const [m, setM] = useState<MetricsDto | undefined>(undefined);
  const [err, setErr] = useState('');
  useEffect(() => {
    apiFetch<MetricsDto>('/api/v1/inbox/metrics')
      .then(setM)
      .catch((e) => setErr(e instanceof ApiRequestError ? e.error.message : 'Nie udało się wczytać metryk.'));
  }, []);
  if (err) return <p role="alert">{err}</p>;
  if (!m) return <p>Wczytywanie.</p>;
  return (
    <dl data-testid="metrics">
      <dt>Liczba decyzji</dt>
      <dd>{m.total}</dd>
      <dt>Mediana czasu decyzji</dt>
      <dd>{m.median_decision_ms === null ? 'brak danych' : formatDecisionTime(m.median_decision_ms)}</dd>
      <dt>Odsetek edycji</dt>
      <dd>{formatPercent(m.edit_rate)}</dd>
      <dt>Próbki audytu</dt>
      <dd>{m.audit_samples}</dd>
      <dt>Pozycje kontrolne: wychwycone</dt>
      <dd>
        {m.control.caught} z {m.control.shown} ({formatPercent(m.control.hit_rate)})
      </dd>
    </dl>
  );
}
