'use client';

import { useState } from 'react';
import { apiFetch, ApiRequestError } from '../api/client';
import { Badge, BigButton, Card } from './components';
import { normalizeRoleDraft, validateRoleForm, type RoleDraftPreviewVm } from './small-team-model';
import { useToast } from './Toast';

/** Formularz "Zatrudnij własną rolę": opis -> podgląd szkicu -> Zatwierdź (prośba o zatrudnienie w Skrzynce) albo Odrzuć. */
export function CustomRoleForm() {
  const toast = useToast();
  const [v, setV] = useState({ roleName: '', position: '', duties: '', ownerRef: '' });
  const [errors, setErrors] = useState<string[]>([]);
  const [draft, setDraft] = useState<RoleDraftPreviewVm | undefined>();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });

  async function preview() {
    const r = validateRoleForm(v);
    if (!r.ok) return setErrors(r.errors);
    setErrors([]);
    setBusy(true);
    try {
      const d = normalizeRoleDraft(await apiFetch<unknown>('/api/v1/ai-hr/custom-roles', { method: 'POST', body: r.body, csrf: true }));
      if (!d) throw new Error('shape');
      setDraft(d);
    } catch (e) {
      setErrors([e instanceof ApiRequestError ? e.error.message : 'Nie udało się przygotować szkicu.']);
    } finally {
      setBusy(false);
    }
  }

  async function decide(kind: 'approve' | 'reject') {
    if (!draft) return;
    if (kind === 'reject' && reason.trim().length < 3) return setErrors(['Podaj powód odrzucenia (min. 3 znaki).']);
    setBusy(true);
    try {
      const d = normalizeRoleDraft(await apiFetch<unknown>(`/api/v1/ai-hr/custom-roles/${draft.id}/${kind}`, { method: 'POST', body: kind === 'reject' ? { reason: reason.trim() } : {}, csrf: true }));
      if (d) setDraft(d);
      setErrors([]);
      toast(kind === 'approve' ? 'Zatwierdzono. Wniosek o zatrudnienie czeka w Skrzynce.' : 'Szkic odrzucony.');
    } catch (e) {
      setErrors([e instanceof ApiRequestError ? e.error.message : 'Nie udało się zapisać decyzji (wymagana rola admin).']);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ui-grid" data-testid="custom-role-form">
      <Card title="Zatrudnij własną rolę" headingId="cr-h" active>
        <p className="muted">Opisz rolę ogólnie, bez imion i danych osobowych. Agent HR przygotuje szkic z minimalnymi uprawnieniami.</p>
        <div className="field"><label htmlFor="cr-name">Rola</label><input id="cr-name" value={v.roleName} onChange={set('roleName')} maxLength={100} /></div>
        <div className="field"><label htmlFor="cr-pos">Stanowisko</label><input id="cr-pos" value={v.position} onChange={set('position')} maxLength={100} /></div>
        <div className="field"><label htmlFor="cr-duties">Obowiązki (każdy w osobnym wierszu)</label><textarea id="cr-duties" rows={5} value={v.duties} onChange={set('duties')} /></div>
        <div className="field"><label htmlFor="cr-owner">Przełożony (stanowisko)</label><input id="cr-owner" value={v.ownerRef} onChange={set('ownerRef')} maxLength={120} /></div>
        {errors.length ? <ul role="alert" className="form-error">{errors.map((e) => <li key={e}>{e}</li>)}</ul> : null}
        <div className="hr-nav"><BigButton disabled={busy || draft !== undefined} onClick={() => void preview()}>Przygotuj szkic</BigButton></div>
      </Card>
      {draft ? (
        <Card title={`Podgląd szkicu: ${draft.title}`} headingId="cr-p">
          <p><Badge earned={draft.status === 'approved'}>{draft.status === 'draft' ? 'Do decyzji' : draft.status === 'approved' ? 'Zatwierdzony' : 'Odrzucony'}</Badge> <span className="muted">{draft.source === 'llm' ? 'Projekt agenta HR' : 'Szablon (bez AI)'}</span></p>
          <p>{draft.description}</p>
          <p><strong>Zakres:</strong></p>
          <ul className="hr-can">{draft.scopeIn.map((t) => <li key={t}>{t}</li>)}</ul>
          <p><strong>Poza zakresem:</strong></p>
          <ul className="hr-can">{draft.scopeOut.map((t) => <li key={t}>{t}</li>)}</ul>
          <p><strong>Narzędzia:</strong> {draft.tools.join(', ')}. Samodzielność: przygotowuje szkice, zawsze pyta.</p>
          {draft.modules.length ? <p className="muted">Rekomendowane moduły (nie włączają się same): {draft.modules.join(', ')}.</p> : null}
          <p><strong>Zasady akceptacji:</strong></p>
          <ul className="hr-can">{draft.policies.map((p) => <li key={p.label}>{p.label}: {p.mode}</li>)}</ul>
          <p className="hr-note">Zatwierdzenie nie tworzy agenta. Wysyła wniosek do Skrzynki, a agent powstaje dopiero po Twojej decyzji tam.</p>
          {draft.status === 'draft' ? (
            <>
              <div className="field"><label htmlFor="cr-reason">Powód odrzucenia (tylko przy odrzuceniu)</label><input id="cr-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></div>
              <div className="hr-nav"><BigButton disabled={busy} onClick={() => void decide('approve')}>Zatwierdź</BigButton><BigButton variant="ghost" disabled={busy} onClick={() => void decide('reject')}>Odrzuć</BigButton></div>
            </>
          ) : (
            <div className="hr-nav"><BigButton href="/inbox">Przejdź do skrzynki</BigButton></div>
          )}
        </Card>
      ) : null}
    </div>
  );
}
