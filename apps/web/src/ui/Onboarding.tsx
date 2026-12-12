import type { DashboardDto } from '../dashboard/model';
import { BigButton, Badge, Card, GuideBubble, ProgressBar } from './components';
import { Illustration } from './Illustration';
import { onboardingSteps } from './model';

export function Onboarding({ data }: { data: DashboardDto | undefined }) {
  const steps = onboardingSteps(data);
  const done = steps.filter((s) => s.done).length;
  const activeIdx = steps.findIndex((s) => !s.done);
  const active = activeIdx >= 0 ? steps[activeIdx] : undefined;
  return (
    <div className="ui-grid ui-page ob" data-testid="onboarding">
      <Card title={`Zrobione: ${done} z ${steps.length}`} headingId="ob-h" active className="ob-progress">
        <ProgressBar value={done} max={steps.length} label={`Ukończone kroki: ${done} z ${steps.length}`} />
      </Card>
      <div className="ob-cols">
        <div className="ob-left ui-grid">
          <div className="ob-hero" aria-hidden="true">
            <Illustration kind={done === steps.length ? 'check' : 'rocket'} />
          </div>
          {active ? (
            <GuideBubble title={`Zacznij od: ${active.title}`} text="Jedno kliknięcie i jesteś o krok dalej. Ja poprowadzę Cię przez resztę." action={{ href: active.href, label: active.cta }} />
          ) : (
            <GuideBubble title="Gotowe, firma rusza" text="Wszystkie kroki za Tobą. Zajrzyj do Skrzynki, tam agenci proszą o Twoje tak." action={{ href: '/inbox', label: 'Przejdź do skrzynki' }} />
          )}
        </div>
        <Card title="Plan konfiguracji" headingId="ob-plan" actions={<span className="ui-label">Kroków: {steps.length}</span>}>
          <ol className="ob-steps ui-stagger" aria-label="Kroki">
            {steps.map((s, i) => (
              <li key={s.key} className="ob-step-item" data-done={s.done ? 'true' : undefined} data-active={i === activeIdx ? 'true' : undefined} aria-current={i === activeIdx ? 'step' : undefined}>
                <span className="ob-n" aria-hidden="true">{s.done ? '✓' : i + 1}</span>
                <div className="ob-t">
                  <div className="ob-t-h">
                    <h3>{i + 1}. {s.title}</h3>
                    <Badge earned={s.done}>{s.done ? 'Zrobione' : i === activeIdx ? 'Teraz' : 'Do zrobienia'}</Badge>
                  </div>
                  <p className="muted">{s.text}</p>
                  {!s.done ? <BigButton href={s.href} variant={i === activeIdx ? undefined : 'ghost'}>{s.cta}</BigButton> : null}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </div>
  );
}
