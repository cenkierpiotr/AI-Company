// Etykieta AI zdjecia agenta (art. 50 AI Act). Metadane sa zawsze obecne, nie da sie ich wylaczyc.
export const PHOTO_AI_LABEL_CODE = 'ai_generated';
export const PHOTO_AI_LABEL_TEXT = 'Obraz wygenerowany przez AI';

export interface LabeledPhoto {
  aiLabel: typeof PHOTO_AI_LABEL_CODE;
  aiLabelText: string;
}

export function labelPhoto<T extends object>(photo: T): T & LabeledPhoto {
  return { ...photo, aiLabel: PHOTO_AI_LABEL_CODE, aiLabelText: PHOTO_AI_LABEL_TEXT };
}

// Awatar zastepczy (Omnius niedostepny): neutralny, z ta sama etykieta.
export function fallbackAvatar(): LabeledPhoto & { kind: 'neutral_avatar' } {
  return labelPhoto({ kind: 'neutral_avatar' as const });
}
