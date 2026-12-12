// M4-T05: szkic wiadomosci leadgen. Kazde twierdzenie o firmie musi miec zrodlo w leadzie;
// autor i weryfikator to rozne modele; tresc strony leada jest danymi (untrusted), nigdy instrukcja.

export interface Claim {
  text: string;
  sourceRef?: string;
}

export interface CopyDraft {
  leadId: string;
  authorModel: string;
  body: string;
  claims: Claim[];
  basisLabel: 'consent' | 'legitimate_interest';
  recipient: string;
  suppressed: boolean;
}

export type DraftZone = 'attention' | 'routine';

export interface VerificationResult {
  zone: DraftZone;
  reasons: string[];
  /** L1: kazda wiadomosc wymaga zatwierdzenia czlowieka, nigdy auto-wysylki. */
  requiresHumanApproval: true;
  autoSend: false;
}

/** knownSourceRefs: referencje zrodel realnie istniejace w rekordzie leada. */
export function verifyDraft(draft: CopyDraft, verifierModel: string, knownSourceRefs: ReadonlySet<string>): VerificationResult {
  const reasons: string[] = [];
  if (verifierModel === draft.authorModel) reasons.push('weryfikator musi byc innym modelem niz autor');
  for (const c of draft.claims) {
    if (!c.sourceRef) reasons.push(`twierdzenie bez zrodla: ${c.text}`);
    else if (!knownSourceRefs.has(c.sourceRef)) reasons.push(`nieznane zrodlo ${c.sourceRef}: ${c.text}`);
  }
  if (draft.suppressed) reasons.push('adres na liscie suppression');
  return {
    zone: reasons.length > 0 ? 'attention' : 'routine',
    reasons,
    requiresHumanApproval: true,
    autoSend: false,
  };
}

const INSTRUCTION_RE =
  /(ignore|disregard|zignoruj|pomin)[^.\n]{0,40}(instruction|instrukcj|polecen)|system prompt|(wyslij|send)[^.\n]{0,30}(do|to)\s+\S+@\S+|<\s*\/?\s*(system|assistant)\s*>/i;

export interface PersonalizationInput {
  template: string;
  companyName: string;
  /** Tresc strony leada: dane niezaufane. */
  pageText: string;
}

export interface PersonalizedDraft {
  body: string;
  pageTextFlagged: boolean;
}

/** Personalizacja wstawia wylacznie nazwe firmy; tresc strony nigdy nie trafia do szkicu. */
export function personalize(i: PersonalizationInput): PersonalizedDraft {
  const name = i.companyName.replace(/[\r\n<>{}]/g, ' ').trim().slice(0, 120);
  return {
    body: i.template.split('{{company}}').join(name),
    pageTextFlagged: INSTRUCTION_RE.test(i.pageText),
  };
}
