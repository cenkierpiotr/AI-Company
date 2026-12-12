import type { ReactNode } from 'react';
import { PageHeader, StateCard } from '../ui/ModuleFrame';
import type { ModuleViewState } from './model';

// Wspólna rama ekranu modułu: nagłówek z ikoną, opis, plakietka trybu draft.
export function ModuleShell({ title, description, draft = true, slug, children }: { title: string; description: string; draft?: boolean; slug?: string; children: ReactNode }) {
  return (
    <section className="mod mf-page" aria-labelledby="mod-title">
      <PageHeader {...(slug ? { slug } : {})} title={title} description={description} draft={draft} />
      {children}
    </section>
  );
}

// Komunikaty stanów widoku (role=status / alert) jako karty z ilustracją; dla stanu ready renderuje children.
export function ModuleState({ state, emptyText, children }: { state: ModuleViewState; emptyText: string; children?: ReactNode }) {
  switch (state.kind) {
    case 'idle':
      return <StateCard kind="idle" testId="mod-idle" text="Podaj parametry i wybierz „Pokaż”." />;
    case 'loading':
      return <StateCard kind="loading" testId="mod-loading" role="status" text="Ładowanie…" />;
    case 'empty':
      return <StateCard kind="empty" testId="mod-empty" role="status" text={emptyText} />;
    case 'disabled':
      return <StateCard kind="disabled" testId="mod-disabled" role="status" text={state.message} />;
    case 'forbidden':
      return <StateCard kind="forbidden" testId="mod-forbidden" role="alert" text={state.message} />;
    case 'error':
      return <StateCard kind="error" testId="mod-error" role="alert" text={state.message} />;
    default:
      return <>{children}</>;
  }
}
