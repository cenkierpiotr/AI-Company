'use client';

import { useState } from 'react';
import { ACTION_CATEGORIES, APPROVAL_PRESETS, CATEGORY_LABELS_PL, type ActionCategory, type ApprovalMode, type PresetId } from '@acos/contracts';
import { ApiRequestError, apiFetch } from '../api/client';

export const MODE_LABELS_PL: Record<ApprovalMode, string> = {
  auto: 'Automatycznie',
  auto_notify: 'Automatycznie i powiadom',
  require_approval: 'Wymaga mojej zgody',
};

const MODES: readonly ApprovalMode[] = ['auto', 'auto_notify', 'require_approval'];
const CONSENT_CATEGORIES: readonly ActionCategory[] = ['payment', 'tax_filing'];
export const CONSENT_TEXT_VERSION = 'v1';
export const CONSENT_TEXT_PL =
  'Rozumiem, że w tej kategorii agent wykona akcję bez mojej akceptacji, a skutki prawne i finansowe są nieodwracalne. Potwierdzam świadomie.';

export interface PolicyRow {
  id: string;
  scope: string;
  category: ActionCategory | null;
  agent_id: string | null;
  mode: ApprovalMode;
  version: number;
  enabled: boolean;
}

export interface ApprovalOverview {
  policies: PolicyRow[];
  default_mode: ApprovalMode;
  enforcement: boolean;
  consents: Record<string, boolean>;
}

export interface AutoActionRow {
  id: string;
  agentId: string;
  category: string;
  mode: string;
  createdAt: string;
}

// Tryb widoczny w macierzy dla kategorii: wiersz scope=category albo domyślny instancji.
export function modeForCategory(o: ApprovalOverview, c: ActionCategory): ApprovalMode {
  if (c === 'data_deletion') return 'require_approval';
  const row = o.policies.find((p) => p.enabled && p.scope === 'category' && p.category === c);
  return row ? row.mode : o.default_mode;
}

export function ApprovalPolicyPanel({ overview, autoActions }: { overview: ApprovalOverview | null; autoActions: AutoActionRow[] }) {
  const [state, setState] = useState<ApprovalOverview | null>(overview);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [consentFor, setConsentFor] = useState<ActionCategory | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [sim, setSim] = useState<string | undefined>();

  if (!state) return <p role="alert" className="form-error">Nie udało się wczytać polityk akceptacji.</p>;

  async function reload() {
    setState(await apiFetch<ApprovalOverview>('/admin/approval-policies'));
  }
  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      await fn();
      await reload();
      setNotice(ok);
    } catch (e) {
      setError(e instanceof ApiRequestError ? `${e.error.message} ${e.error.hint}` : 'Nie udało się zapisać zmiany.');
    }
    setBusy(false);
  }
  const setMode = (category: ActionCategory, mode: ApprovalMode) =>
    run(
      () => apiFetch('/admin/approval-policies', { method: 'PUT', body: { policy: { scope: 'category', category, mode }, reason: 'zmiana z macierzy w ustawieniach' } }),
      'Zapisano. Zmiana trafiła do audytu.',
    );
  const preset = (id: PresetId) =>
    run(() => apiFetch('/admin/approval-policies/preset', { method: 'POST', body: { preset: id, reason: 'wybór presetu w ustawieniach' } }), `Zastosowano preset: ${APPROVAL_PRESETS[id].label_pl}.`);
  const grant = (c: ActionCategory) =>
    run(
      async () => {
        await apiFetch('/admin/approval-policies/consent', {
          method: 'POST',
          body: { category: c, confirm: confirmed, text_version: CONSENT_TEXT_VERSION, reason: 'jawne potwierdzenie właściciela' },
        });
        setConsentFor(null);
        setConfirmed(false);
      },
      'Potwierdzenie zapisane w audycie. Możesz teraz ustawić tryb automatyczny w tej kategorii.',
    );
  const revoke = (c: ActionCategory) =>
    run(() => apiFetch('/admin/approval-policies/consent/revoke', { method: 'POST', body: { category: c } }), 'Cofnięto potwierdzenie; kategoria wróciła do akceptacji.');
  async function simulate(c: ActionCategory) {
    try {
      const r = await apiFetch<{ mode: ApprovalMode; floors: { messagePl: string }[] }>('/admin/approval-policies/simulate', { method: 'POST', body: { category: c } });
      setSim(`${CATEGORY_LABELS_PL[c]}: ${MODE_LABELS_PL[r.mode]}${r.floors.length ? ` (bezpiecznik: ${r.floors[0]?.messagePl})` : ''}`);
    } catch {
      setSim('Symulacja nie powiodła się.');
    }
  }

  return (
    <div className="ap-panel" data-testid="approval-policy-panel">
      <p className="muted">
        Decydujesz, które akcje agentów wykonują się same, a które czekają na Ciebie. Usuwanie danych zawsze wymaga Twojej zgody. Płatności i deklaracje podatkowe wymagają dodatkowo osobnego potwierdzenia, zanim włączysz tryb automatyczny.
      </p>
      {!state.enforcement ? <p role="note" className="set-warn">Polityki są wyłączone wyłącznikiem awaryjnym: wszystko czeka na Twoją zgodę.</p> : null}
      {error ? <p role="alert" className="form-error">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}

      <div className="ap-presets" role="group" aria-label="Gotowe zestawy ustawień">
        {(Object.keys(APPROVAL_PRESETS) as PresetId[]).map((id) => (
          <div key={id} className="ap-preset ui-card">
            <strong>{APPROVAL_PRESETS[id].label_pl}</strong>
            <p className="muted">{APPROVAL_PRESETS[id].description_pl}</p>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void preset(id)}>
              Zastosuj: {APPROVAL_PRESETS[id].label_pl}
            </button>
          </div>
        ))}
      </div>

      <table className="ap-matrix">
        <caption>Co robią agenci w każdej kategorii</caption>
        <thead>
          <tr>
            <th scope="col">Kategoria</th>
            {MODES.map((m) => (
              <th key={m} scope="col">{MODE_LABELS_PL[m]}</th>
            ))}
            <th scope="col">Sprawdź</th>
          </tr>
        </thead>
        <tbody>
          {ACTION_CATEGORIES.map((c) => {
            const cur = modeForCategory(state, c);
            const locked = c === 'data_deletion';
            const needsConsent = CONSENT_CATEGORIES.includes(c) && !state.consents[c];
            return (
              <tr key={c} data-category={c}>
                <th scope="row">
                  {CATEGORY_LABELS_PL[c]}
                  {locked ? <span className="ap-lock" title="Twarda podłoga: nie do zmiany"> (zablokowane: usuwanie danych jest nieodwracalne)</span> : null}
                </th>
                {MODES.map((m) => {
                  const blocked = locked ? m !== 'require_approval' : needsConsent && m !== 'require_approval';
                  return (
                    <td key={m}>
                      <input
                        type="radio"
                        name={`mode-${c}`}
                        id={`mode-${c}-${m}`}
                        aria-label={`${CATEGORY_LABELS_PL[c]}: ${MODE_LABELS_PL[m]}`}
                        checked={cur === m}
                        disabled={busy || blocked}
                        onChange={() => void setMode(c, m)}
                      />
                    </td>
                  );
                })}
                <td>
                  <button type="button" className="btn btn-ghost" onClick={() => void simulate(c)}>Sprawdź</button>
                  {needsConsent ? (
                    <button type="button" className="btn btn-ghost" onClick={() => setConsentFor(c)}>Odblokuj automat…</button>
                  ) : CONSENT_CATEGORIES.includes(c) ? (
                    <button type="button" className="btn btn-ghost" onClick={() => void revoke(c)}>Cofnij potwierdzenie</button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {sim ? <p role="status">{sim}</p> : null}

      {consentFor ? (
        <div className="ap-consent ui-card" role="dialog" aria-labelledby="ap-consent-h">
          <h3 id="ap-consent-h">Potwierdzenie: {CATEGORY_LABELS_PL[consentFor]}</h3>
          <p>{CONSENT_TEXT_PL}</p>
          <div className="field">
            <input id="ap-consent-ok" type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.currentTarget.checked)} />
            <label htmlFor="ap-consent-ok" className="set-check-label">Rozumiem i potwierdzam.</label>
          </div>
          <button type="button" className="btn" disabled={!confirmed || busy} onClick={() => void grant(consentFor)}>Zapisz potwierdzenie</button>
          <button type="button" className="btn btn-ghost" onClick={() => { setConsentFor(null); setConfirmed(false); }}>Anuluj</button>
        </div>
      ) : null}

      <h3>Wykonane automatem</h3>
      {autoActions.length === 0 ? (
        <p className="muted">Na razie nic nie wykonało się samo.</p>
      ) : (
        <ul className="ap-auto">
          {autoActions.map((a) => (
            <li key={a.id}>
              {a.createdAt.slice(0, 16).replace('T', ' ')}: {CATEGORY_LABELS_PL[a.category as ActionCategory] ?? a.category} ({a.mode === 'auto_notify' ? 'z powiadomieniem' : 'automatycznie'})
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
