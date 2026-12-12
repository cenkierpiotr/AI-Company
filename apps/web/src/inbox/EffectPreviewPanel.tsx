import { buildEffectPreview } from './effect-preview';

// Panel "podgląd skutku": co wyjdzie, do kogo, z jakimi danymi i jaki zasięg. Wyłącznie deterministycznie z intencji.
export function EffectPreviewPanel({ type, payload }: { type: string; payload: Record<string, unknown> }) {
  const fx = buildEffectPreview(type, payload);
  return (
    <aside className="effect-preview" data-testid="effect-preview" aria-label="Podgląd skutku">
      <h3>Podgląd skutku</h3>
      <dl>
        <dt>Co się stanie</dt>
        <dd>{fx.action}</dd>
        <dt>Do kogo</dt>
        <dd>{fx.recipients.length > 0 ? fx.recipients.join(', ') : 'Nikt spoza organizacji'}</dd>
        <dt>Z jakimi danymi</dt>
        <dd>
          <ul>
            {fx.data.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </dd>
        <dt>Zasięg skutku</dt>
        <dd>{fx.blastRadius}</dd>
        <dt>Odwracalność</dt>
        <dd>{fx.reversibility}</dd>
      </dl>
    </aside>
  );
}
