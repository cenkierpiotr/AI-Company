import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { AiLabelSettingsForm } from '../../src/components/AiLabelSettingsForm';
import { FeatureSettingsPanel, type FeatureItem } from '../../src/components/FeatureSettingsPanel';
import { ApprovalPolicyPanel, type ApprovalOverview, type AutoActionRow } from '../../src/components/ApprovalPolicyPanel';
import { SettingsNav } from '../../src/components/SettingsNav';
import { MotionToggle } from '../../src/ui/MotionToggle';
import { SoundToggle } from '../../src/ui/SoundToggle';
import { Badge, Card, ProgressBar } from '../../src/ui/components';
import { CORE_INTERNAL_URL, requireSession } from '../../src/lib/session';

export const metadata: Metadata = { title: 'Ustawienia' };

async function loadEnabled(): Promise<boolean> {
  const jar = await cookies();
  const cookie = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}/admin/ai-label`, { headers: { cookie }, cache: 'no-store' });
    if (!res.ok) return true;
    return ((await res.json()) as { enabled: boolean }).enabled !== false;
  } catch {
    return true;
  }
}

async function loadFeatures(): Promise<FeatureItem[]> {
  const jar = await cookies();
  const cookie = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}/api/settings/features`, { headers: { cookie }, cache: 'no-store' });
    if (!res.ok) return [];
    return ((await res.json()) as { features: FeatureItem[] }).features;
  } catch {
    return [];
  }
}

async function coreJson<T>(path: string): Promise<T | null> {
  const jar = await cookies();
  const cookie = jar.getAll().map((c) => `${c.name}=${c.value}`).join('; ');
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}${path}`, { headers: { cookie }, cache: 'no-store' });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export default async function SettingsPage() {
  await requireSession('admin');
  const [enabled, features, approvals, auto] = await Promise.all([
    loadEnabled(),
    loadFeatures(),
    coreJson<ApprovalOverview>('/admin/approval-policies'),
    coreJson<{ actions: AutoActionRow[] }>('/admin/approval-auto-actions'),
  ]);
  const on = features.filter((f) => f.enabled).length;
  return (
    <section className="st">
      <div className="pg-head">
        <div>
                    <h1>Ustawienia i integracje</h1>
          <p>Zabezpieczenia, integracje i wygoda korzystania.</p>
        </div>
        {features.length > 0 ? (
          <div className="st-score ui-card" role="group" aria-label="Włączone integracje">
            <span className="ui-label">Włączone integracje</span>
            <strong className="st-score-n">{on} / {features.length}</strong>
            <ProgressBar value={on} max={features.length} label={`Włączone integracje: ${on} z ${features.length}`} />
          </div>
        ) : null}
      </div>
      <div className="st-audit ui-card" role="note">
        <div>
          <strong>Zmiany trafiają do audytu</strong>
          <p className="muted">Każda modyfikacja uprawnień i integracji jest rejestrowana w dzienniku bezpieczeństwa.</p>
        </div>
        <Badge earned>Dziennik aktywny</Badge>
      </div>
      <div className="st-layout">
        <SettingsNav />
        <div className="st-main">
          <div id="set-comfort-sec">
            <Card title="Wygoda" headingId="set-comfort">
              <MotionToggle />
              <p className="muted">Wyłącza ruch i animacje. Domyślnie szanujemy ustawienie systemu.</p>
              <SoundToggle />
              <p className="muted">Krótkie dźwięki przy decyzji i awansie. Domyślnie wyłączone.</p>
            </Card>
          </div>
          <div id="set-approvals">
            <h2>Akceptacje: co agenci robią sami</h2>
            <ApprovalPolicyPanel overview={approvals} autoActions={auto?.actions ?? []} />
          </div>
          <div id="set-ai-label">
            <h2>Oznaczenie treści generowanych przez AI</h2>
            <details className="st-why"><summary>Dlaczego to ważne</summary><p className="muted">Prawo (art. 50 AI Act) wymaga informowania, że odbiorca rozmawia z systemem AI. Oznaczenie jest włączone domyślnie.</p></details>
            <AiLabelSettingsForm enabled={enabled} />
          </div>
          <div id="set-integrations">
            <h2>Przełączniki opcjonalnych integracji</h2>
            <p className="muted">Wszystkie przełączniki są domyślnie wyłączone. Każda zmiana jest zapisywana w audycie.</p>
            <FeatureSettingsPanel features={features} />
          </div>
        </div>
      </div>
    </section>
  );
}
