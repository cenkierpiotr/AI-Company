'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ModuleShell, ModuleState } from '../module-ui/ModuleShell';
import { ModuleTable } from '../module-ui/ModuleTable';
import type { ModuleViewState } from '../module-ui/model';
import { useModuleData } from '../module-ui/useModuleData';
import { buildRequest, missingPathFields, screenBySlug, type QueryDef, type ScreenDef } from './screens';

export function QueryPanel({ q }: { q: QueryDef }) {
  const { state, run } = useModuleData();
  const [values, setValues] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const fetchNow = (v: Record<string, string>) => {
    const missing = missingPathFields(q, v);
    if (missing.length > 0) {
      setFormError(`Uzupełnij pole: ${missing.join(', ')}.`);
      return;
    }
    setFormError(null);
    const req = buildRequest(q, v);
    void run(req.path, req.init);
  };

  useEffect(() => {
    if (q.auto) fetchNow({});
  }, []);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    fetchNow(values);
  };

  return <QueryPanelView q={q} state={state} values={values} formError={formError} onChange={(n, v) => setValues((s) => ({ ...s, [n]: v }))} onSubmit={onSubmit} />;
}

// Czysta warstwa prezentacji (testowalna bez DOM i hooków).
export function QueryPanelView({
  q,
  state,
  values = {},
  formError = null,
  onChange = () => undefined,
  onSubmit = () => undefined,
}: {
  q: QueryDef;
  state: ModuleViewState;
  values?: Record<string, string>;
  formError?: string | null;
  onChange?: (name: string, value: string) => void;
  onSubmit?: (e: FormEvent) => void;
}) {
  const headingId = `q-${q.id}`;
  return (
    <section className="mod-card mf-card" aria-labelledby={headingId}>
      <h2 id={headingId}>{q.title}</h2>
      {q.fields.length > 0 ? (
        <form className="mod-form" onSubmit={onSubmit}>
          {q.fields.map((f) => (
            <label key={f.name}>
              {f.label}
              <input name={f.name} type={f.type ?? 'text'} placeholder={f.placeholder} value={values[f.name] ?? ''} onChange={(e) => onChange(f.name, e.target.value)} />
            </label>
          ))}
          <button type="submit" disabled={state.kind === 'loading'}>
            Pokaż
          </button>
        </form>
      ) : null}
      {formError ? (
        <p role="alert" className="mod-error" data-testid="mod-form-error">
          {formError}
        </p>
      ) : null}
      <ModuleState state={state} emptyText={q.empty}>
        {state.kind === 'ready' ? <ModuleTable caption={q.title} rows={state.rows} /> : null}
      </ModuleState>
    </section>
  );
}

export function ScreenViewStatic({ screen, children }: { screen: ScreenDef; children: React.ReactNode }) {
  return (
    <ModuleShell slug={screen.slug} title={screen.title} description={screen.description}>
      {screen.noApiNote ? (
        <p className="mf-note" role="status" data-testid="mod-no-api">
          {screen.noApiNote}
        </p>
      ) : null}
      {children}
    </ModuleShell>
  );
}

export function ScreenView({ slug }: { slug: string }) {
  const screen = screenBySlug(slug);
  return (
    <ScreenViewStatic screen={screen}>
      {screen.queries.map((q) => (
        <QueryPanel key={q.id} q={q} />
      ))}
    </ScreenViewStatic>
  );
}
