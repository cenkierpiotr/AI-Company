'use client';

import { useState } from 'react';
import { StateCard } from '../ui/ModuleFrame';
import { Badge } from '../ui/components';
import { ApiRequestError, apiFetch } from '../api/client';
import { SystemClock, type WhistleReportDetail, type WhistleReportListed } from '@acos/contracts';

// Jedna prawda o czasie: porownanie z biezaca chwila przez Clock, nie new Date().
const clock = new SystemClock();

// Panel compliance: odczyt zgłoszenia z treścią (deszyfrowanie po stronie core)
// i potwierdzenie przyjęcia w terminie ustawowym.
function ReportRow({ report }: { report: WhistleReportListed }) {
  const [detail, setDetail] = useState<WhistleReportDetail | undefined>();
  const [status, setStatus] = useState<WhistleReportListed['status']>(report.status);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function onOpen() {
    if (detail) {
      setDetail(undefined);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      setDetail(await apiFetch<WhistleReportDetail>(`/api/v1/whistle/reports/${report.id}`));
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.error.message : 'Nie udało się odczytać zgłoszenia.');
    } finally {
      setBusy(false);
    }
  }

  async function onAck() {
    setBusy(true);
    setError(undefined);
    try {
      await apiFetch<void>(`/api/v1/whistle/reports/${report.id}/acknowledge`, { method: 'POST' });
      setStatus('acknowledged');
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.error.message : 'Nie udało się potwierdzić przyjęcia.');
    } finally {
      setBusy(false);
    }
  }

  const overdue =
    report.ack_due_at !== null && status === 'new' && new Date(report.ack_due_at) < clock.now();
  return (
    <li className="report mf-report">
      <p>
        <strong>{report.case_number}</strong> (przyjęto: {report.received_at}; status:{' '}
        <Badge {...(status === 'new' ? { tone: 'warn' as const } : {})}>{status === 'new' ? 'nowe' : status === 'acknowledged' ? 'potwierdzone' : 'zamknięte'}</Badge>
        {overdue ? <Badge tone="danger">po terminie</Badge> : null})
      </p>
      <button type="button" onClick={onOpen} disabled={busy}>
        {detail ? 'Ukryj treść' : 'Odczytaj treść'}
      </button>
      {status === 'new' ? (
        <button type="button" onClick={onAck} disabled={busy}>
          Potwierdź przyjęcie
        </button>
      ) : null}
      {detail ? <blockquote>{detail.content}</blockquote> : null}
      {error ? (
        <p role="alert" className="form-error mf-banner" data-tone="danger">
          {error}
        </p>
      ) : null}
    </li>
  );
}

export function WhistlePanel({ reports }: { reports: WhistleReportListed[] }) {
  if (reports.length === 0) {
    return <StateCard kind="empty" role="status" testId="state-empty" art="shield" text="Brak zgłoszeń. Lista odświeży się po ponownym wejściu na stronę." />;
  }
  return (
    <ul className="mf-reports">
      {reports.map((r) => (
        <ReportRow key={r.id} report={r} />
      ))}
    </ul>
  );
}
