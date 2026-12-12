import type { ReactNode } from 'react';
import { Badge } from '../ui/components';
import { PageHeader, StateCard } from '../ui/ModuleFrame';
import { enumLabel, enumTone } from '../ui/labels';

// M1-T13: widok rejestru zgodności (systemy AI, ROPA, dostawcy). Dane z API core;
// kolumny tekstowe rejestru to opisy czynności i nazwy firm, bez danych osobowych.

export interface ComplianceSystemView {
  id: string;
  name: string;
  version: number;
  purpose: string;
  risk_class: string;
  provider: string;
  updated_at: string;
}

export interface ComplianceRopaView {
  id: string;
  system_id: string;
  purpose: string;
  categories: string[];
  legal_basis: string;
  retention: string;
  processors: string[];
  updated_at: string;
}

export interface ComplianceProcessorView {
  id: string;
  name: string;
  dpa_signed_at: string | null;
  country: string;
  scope: string;
}

export interface CompliancePageViewProps {
  systems: ComplianceSystemView[];
  ropa: ComplianceRopaView[];
  processors: ComplianceProcessorView[];
  // Komunikaty błędów pobierania per sekcja (systems/ropa/processors); brak wpisu = dane są.
  errors?: Partial<Record<'systems' | 'ropa' | 'processors', string>>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mf-card" aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <StateCard kind="empty" role="status" testId="state-empty" art="shield" text={text} />;
}

// Zakladki jako nawigacja kotwowa (bez JS): kazda sekcja ma id uzywane w spisie.
const TABS: Array<{ id: string; label: string }> = [
  { id: 'systemy', label: 'Systemy AI' },
  { id: 'ropa', label: 'Rejestr czynności (ROPA)' },
  { id: 'dostawcy', label: 'Dostawcy (umowy powierzenia)' },
];

export function CompliancePageView({ systems, ropa, processors, errors = {} }: CompliancePageViewProps) {
  return (
    <section className="mf-page">
      <PageHeader
        slug="compliance"
        title="Zgodność (compliance)"
        description="Rejestr systemów AI, czynności przetwarzania (art. 30 RODO) i dostawców. Zmiany rejestru są dostępne wyłącznie dla administratora; każda operacja jest zapisywana w audycie."
        actions={
          <a className="mf-link-btn" href="/api/v1/compliance/ropa.csv">
            Eksport ROPA do CSV
          </a>
        }
      />
      <nav aria-label="Sekcje zgodności" className="mf-tabs">
        <ul>
          {TABS.map((t) => (
            <li key={t.id}>
              <a href={`#${t.id}`}>{t.label}</a>
            </li>
          ))}
        </ul>
      </nav>

      <Section title="Systemy AI">
        {errors['systems'] ? <StateCard kind="error" role="alert" testId="state-error-systems" text={errors['systems']} /> : null}
        {systems.length === 0 ? (
          <Empty text="Brak wpisów w rejestrze systemów AI" />
        ) : (
          <div className="mf-table-wrap">
          <table className="mf-table">
            <thead>
              <tr>
                <th scope="col">Nazwa</th>
                <th scope="col">Wersja</th>
                <th scope="col">Klasa ryzyka</th>
                <th scope="col">Dostawca</th>
              </tr>
            </thead>
            <tbody>
              {systems.map((s) => (
                <tr key={s.id}>
                  <td data-label="Nazwa">{s.name}</td>
                  <td data-label="Wersja">{s.version}</td>
                  <td data-label="Klasa ryzyka">
                    <Badge {...(enumTone(s.risk_class) ? { tone: enumTone(s.risk_class) } : {})}>{enumLabel(s.risk_class)}</Badge>
                  </td>
                  <td data-label="Dostawca">{s.provider}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Section>

      <Section title="Rejestr czynności (ROPA)">
        {errors['ropa'] ? <StateCard kind="error" role="alert" testId="state-error-ropa" text={errors['ropa']} /> : null}
        {ropa.length === 0 ? (
          <Empty text="Brak wpisów w rejestrze ROPA" />
        ) : (
          <div className="mf-table-wrap">
          <table className="mf-table">
            <thead>
              <tr>
                <th scope="col">Cel przetwarzania</th>
                <th scope="col">Podstawa prawna</th>
                <th scope="col">Retencja</th>
              </tr>
            </thead>
            <tbody>
              {ropa.map((r) => (
                <tr key={r.id}>
                  <td data-label="Cel przetwarzania">{r.purpose}</td>
                  <td data-label="Podstawa prawna">{r.legal_basis}</td>
                  <td data-label="Retencja">{r.retention}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Section>

      <Section title="Dostawcy (umowy powierzenia)">
        {errors['processors'] ? <StateCard kind="error" role="alert" testId="state-error-processors" text={errors['processors']} /> : null}
        {processors.length === 0 ? (
          <Empty text="Brak zdefiniowanych dostawców" />
        ) : (
          <div className="mf-table-wrap">
          <table className="mf-table">
            <thead>
              <tr>
                <th scope="col">Nazwa</th>
                <th scope="col">Umowa powierzenia (DPA)</th>
                <th scope="col">Kraj</th>
              </tr>
            </thead>
            <tbody>
              {processors.map((p) => (
                <tr key={p.id}>
                  <td data-label="Nazwa">{p.name}</td>
                  <td data-label="Umowa powierzenia (DPA)">{p.dpa_signed_at ? p.dpa_signed_at.slice(0, 10) : 'brak podpisanej umowy'}</td>
                  <td data-label="Kraj">{p.country}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Section>
    </section>
  );
}
