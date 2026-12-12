'use client';

import { useState, type FormEvent } from 'react';
import { ApiRequestError, apiFetch } from '../api/client';

export interface FeatureField {
  name: string;
  label: string;
  required: boolean;
  placeholder?: string;
}

export interface FeatureItem {
  key: string;
  title: string;
  description: string;
  fields: FeatureField[];
  enabled: boolean;
  config: Record<string, unknown>;
  updated_at: string | null;
}

// Pojedynczy przełącznik opcjonalnej integracji: stan, opis, edycja konfiguracji. Zapis: PUT /api/settings/features/:key (admin, audyt).
export function FeatureSettingRow({ feature }: { feature: FeatureItem }) {
  const [enabled, setEnabled] = useState(feature.enabled);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(feature.fields.map((f) => [f.name, typeof feature.config[f.name] === 'string' ? (feature.config[f.name] as string) : ''])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    const config = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, v.trim()]));
    try {
      await apiFetch(`/api/settings/features/${feature.key}`, { method: 'PUT', body: { enabled, config } });
      setNotice('Zapisano.');
    } catch (err) {
      setError(err instanceof ApiRequestError ? `${err.error.message} ${err.error.hint}` : 'Nie udało się zapisać ustawienia. Spróbuj ponownie.');
    } finally {
      setBusy(false);
    }
  }

  const id = `feature-${feature.key}`;
  return (
    <form onSubmit={onSubmit} className="form ui-card set-feature-card" noValidate aria-labelledby={`${id}-title`}>
      <div className="set-feature-head">
        <span className="set-feature-ico" aria-hidden="true">{feature.title.slice(0, 1).toLocaleUpperCase('pl-PL')}</span>
        <h3 id={`${id}-title`}>{feature.title}</h3>
      </div>
      <p className="set-desc"><strong>Co to zmienia:</strong> {feature.description}</p>
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      <div className="field">
        <input id={`${id}-enabled`} name="enabled" type="checkbox" role="switch" checked={enabled} onChange={(e) => setEnabled(e.currentTarget.checked)} />
        <label htmlFor={`${id}-enabled`}>Włączone (domyślnie wyłączone)</label>
        <span className="set-state" data-on={enabled ? 'true' : 'false'}>{enabled ? 'WŁ.' : 'WYŁ.'}</span>
      </div>
      {feature.fields.map((f) => (
        <div className="field" key={f.name}>
          <label htmlFor={`${id}-${f.name}`}>
            {f.label}
            {f.required ? ' (wymagane po włączeniu)' : ''}
          </label>
          <input
            id={`${id}-${f.name}`}
            name={f.name}
            type="text"
            value={values[f.name] ?? ''}
            placeholder={f.placeholder ?? ''}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setValues((prev) => ({ ...prev, [f.name]: v }));
            }}
          />
        </div>
      ))}
      <button type="submit" disabled={busy}>
        Zapisz
      </button>
    </form>
  );
}

export function FeatureSettingsPanel({ features }: { features: FeatureItem[] }) {
  if (features.length === 0) return <p>Nie udało się wczytać przełączników. Odśwież stronę albo sprawdź rolę admina.</p>;
  return (
    <div className="set-features ui-stagger">
      {features.map((f) => (
        <FeatureSettingRow key={f.key} feature={f} />
      ))}
    </div>
  );
}
