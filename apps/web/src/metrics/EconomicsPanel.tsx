'use client';

import { useEffect, useState } from 'react';
import { Card } from '../ui/components';
import { StateCard } from '../ui/ModuleFrame';
import { ApiRequestError, apiFetch } from '../api/client';
import { economicsCards, type EconomicsDto } from './economics';

export function EconomicsPanel() {
  const [d, setD] = useState<EconomicsDto | undefined>(undefined);
  const [err, setErr] = useState('');
  useEffect(() => {
    apiFetch<EconomicsDto>('/api/v1/metrics/economics')
      .then(setD)
      .catch((e) => setErr(e instanceof ApiRequestError ? e.error.message : 'Nie udało się wczytać raportu.'));
  }, []);
  if (err) return <StateCard kind="error" role="alert" testId="state-error" text={err} />;
  if (!d) return <StateCard kind="loading" role="status" testId="state-loading" text="Wczytywanie." />;
  return (
    <Card title="Wskaźniki" headingId="econ-h">
    <ul data-testid="economics" className="econ-cards">
      {economicsCards(d).map((c) => (
        <li key={c.key} className="econ-card">
          <span className="ui-label">{c.title}</span>
          <strong className="ui-stat-value">{c.value}</strong>
          <span className="muted">{c.text}</span>
        </li>
      ))}
    </ul>
    </Card>
  );
}
