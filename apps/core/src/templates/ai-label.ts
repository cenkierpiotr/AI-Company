// Etykiety AI w treści wychodzącej (art. 50 AI Act, rozporządzenie UE 2024/1689):
// system AI komunikujący się z człowiekiem musi to ujawniać.
// Stopka i nagłówek metadanych są NIEWYŁĄCZALNE żadnym ustawieniem instancji;
// ustawienie ai_sender_label steruje wyłącznie sufiksem w nazwie nadawcy.

// Sufiks dopisywany do nazwy nadawcy, np. "Asystent (AI)".
export const AI_SENDER_SUFFIX = ' (AI)';

// Stopka bazowa: informacja o wygenerowaniu przez system AI (zawsze obecna).
export const AI_FOOTER_TEXT = '\n\nTa wiadomość została wygenerowana przez system sztucznej inteligencji; nadawcą jest agent AI.';

// Nagłówek metadanych (maszynowy znacznik generacji AI; zawsze obecny).
export const AI_GENERATED_HEADER = 'X-AI-Generated';
export const AI_GENERATED_VALUE = 'true';

// Renderuje stopkę treści wychodzącej. Dodatek (M2-T11: Brand Kit, papeteria,
// dane firmy) rozszerza stopkę, nigdy nie zastępuje informacji o AI.
export function renderAiFooter(extension?: string): string {
  return extension === undefined || extension.trim() === '' ? AI_FOOTER_TEXT : `${AI_FOOTER_TEXT}\n${extension}`;
}
