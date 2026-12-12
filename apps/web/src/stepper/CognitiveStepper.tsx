'use client';

import { useEffect, useState } from 'react';
import { PHASES, sortSteps, stepPhase, type StepItem } from './phase';

interface Props {
  taskId: string;
  steps: StepItem[];
  phase: string;
}

// Widok prezentacyjny: fazy pracy agenta + lista kroków (bez efektów, renderowalny po stronie serwera).
export function CognitiveStepper({ taskId, steps, phase }: Props) {
  const current = PHASES.indexOf(phase as (typeof PHASES)[number]);
  return (
    <section className="stepper mf-stepper" aria-label={`Postęp zadania ${taskId}`}>
      <ol className="stepper-phases">
        {PHASES.map((p, i) => (
          <li
            key={p}
            className={i === current ? 'phase phase-current' : i < current ? 'phase phase-done' : 'phase'}
            {...(i === current ? { 'aria-current': 'step' as const } : {})}
          >
            {p}
          </li>
        ))}
      </ol>
      {phase === 'błąd' ? (
        <p role="alert" className="form-error mf-banner" data-tone="danger">
          Agent zgłosił błąd w trakcie pracy.
        </p>
      ) : null}
      {steps.length === 0 && phase !== 'błąd' ? <p className="muted mf-wait">Agent zaczyna pracę, kroki pojawią się tutaj na żywo.</p> : null}
      <ul className="stepper-steps" aria-live="polite">
        {steps.map((s) => (
          <li key={s.seq} data-kind={s.kind}>
            <span className="step-seq">{s.seq}.</span> {s.label}
          </li>
        ))}
      </ul>
    </section>
  );
}

// Wersja żywa: łączy się z SSE (same-origin, cookie sesji) i dokłada kroki w chwili zdarzenia.
export function LiveStepper({ taskId }: { taskId: string }) {
  const [steps, setSteps] = useState<StepItem[]>([]);
  useEffect(() => {
    const es = new EventSource(`/api/v1/events/stream?task_id=${encodeURIComponent(taskId)}`);
    es.addEventListener('task.step', (ev) => {
      try {
        const body = JSON.parse((ev as MessageEvent<string>).data) as { payload: StepItem; ts?: string };
        setSteps((prev) =>
          prev.some((s) => s.seq === body.payload.seq) ? prev : sortSteps([...prev, body.payload]),
        );
      } catch {
        // Uszkodzona ramka: pomijamy.
      }
    });
    return () => es.close();
  }, [taskId]);
  return <CognitiveStepper taskId={taskId} steps={steps} phase={stepPhase(steps)} />;
}
