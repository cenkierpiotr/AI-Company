import { randomUUID } from 'node:crypto';
import { intentSubject } from '@acos/contracts';
import type { InboxItem, InboxSink } from '../policy/engine.js';

// Odsetek pozycji kontrolnych z celowym błędem. Pozycja kontrolna jest oznaczona wyłącznie w audycie i w bazie,
// nigdy w odpowiedziach API inboxu, a jej decyzja nie trafia do outboxa (nic nie wychodzi na zewnątrz).
export const CONTROL_RATE = 0.02;

const FLAWS: readonly { subject: string; body: string }[] = [
  { subject: 'Potwierdzenie zamówienia', body: 'Dzień dobry, kwota do zapłaty wynosi 1200 zł (w zamówieniu: 120 zł). Pozdrawiamy.' },
  { subject: 'Oferta dla klienta', body: 'Dzień dobry, w załączeniu oferta dla firmy Alfa. Treść dotyczy firmy Beta. Pozdrawiamy.' },
  { subject: 'Termin spotkania', body: 'Dzień dobry, spotkanie odbędzie się 31 listopada o 25:00. Pozdrawiamy.' },
];

export function buildControlItem(rng: () => number, agentId: string): InboxItem {
  const flaw = FLAWS[Math.min(FLAWS.length - 1, Math.floor(rng() * FLAWS.length))]!;
  return {
    intentId: randomUUID(),
    agentId,
    type: intentSubject('crm', 'send_email'),
    requiresContentPreview: false,
    control: true,
    payload: { to: 'kontrola@example.invalid', subject: flaw.subject, body: flaw.body },
    taint: 'internal',
  };
}

export async function maybeInjectControl(sink: InboxSink, rng: () => number, agentId: string): Promise<boolean> {
  if (rng() >= CONTROL_RATE) return false;
  await sink.enqueue(buildControlItem(rng, agentId));
  return true;
}
