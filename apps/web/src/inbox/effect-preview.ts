import { addressList, formatAmount } from './render-draft';

// Podgląd skutku zatwierdzenia. Generowany deterministycznie z typu i payloadu intencji (bez LLM).
export interface EffectPreview {
  action: string;
  recipients: string[];
  data: string[];
  blastRadius: string;
  reversibility: string;
}

const s = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

export function buildEffectPreview(type: string, payload: Record<string, unknown>): EffectPreview {
  if (/^intent\.email\./.test(type)) {
    const recipients = [...addressList(payload['to']), ...addressList(payload['cc'])];
    const n = recipients.length;
    return {
      action: 'Wysłanie wiadomości e-mail',
      recipients,
      data: [`Temat: ${s(payload['subject'])}`, `Treść wiadomości (${s(payload['body']).length} znaków)`],
      blastRadius: n === 1 ? '1 odbiorca zewnętrzny' : `${n} odbiorców zewnętrznych`,
      reversibility: 'Nieodwracalne: wysłanej wiadomości nie da się cofnąć.',
    };
  }
  if (/^intent\.payment\./.test(type)) {
    const recipient = s(payload['recipient']);
    return {
      action: 'Przygotowanie przelewu',
      recipients: recipient ? [recipient] : [],
      data: [`Kwota: ${formatAmount(payload['amount'], payload['currency'])}`, `IBAN: ${s(payload['iban'])}`, `Tytuł: ${s(payload['title'])}`],
      blastRadius: 'Skutek finansowy: środki opuszczają konto firmy.',
      reversibility: 'Nieodwracalne po zaksięgowaniu przelewu.',
    };
  }
  if (/^intent\.task\./.test(type)) {
    return {
      action: 'Utworzenie zadania',
      recipients: [],
      data: [`Tytuł: ${s(payload['title'])}`],
      blastRadius: 'Skutek wewnętrzny: bez komunikacji na zewnątrz.',
      reversibility: 'Odwracalne: zadanie można usunąć lub zamknąć.',
    };
  }
  return {
    action: `Akcja ${type}`,
    recipients: [],
    data: Object.keys(payload).map((k) => `Pole: ${k}`),
    blastRadius: 'Zasięg nieznany: typ intencji bez opisu skutku, traktuj jako ryzykowny.',
    reversibility: 'Odwracalność nieznana.',
  };
}
