import { renderDraft } from './render-draft';

// Art. 50 AI Act: szkic w Pulpicie zawsze z widoczna etykieta AI.
export const AI_CONTENT_LABEL_TEXT = 'Treść wygenerowana przez system AI';

// Widok szkicu WYSIWYA: dokładnie tekst z renderDraft, bez interpretacji HTML i bez zmian białych znaków.
export function DraftView({ type, payload }: { type: string; payload: Record<string, unknown> }) {
  return (
    <>
      <p className="ai-label" data-testid="ai-label" role="note">
        {AI_CONTENT_LABEL_TEXT}
      </p>
      <pre className="draft-body" data-testid="draft-body">
        {renderDraft(type, payload)}
      </pre>
    </>
  );
}
