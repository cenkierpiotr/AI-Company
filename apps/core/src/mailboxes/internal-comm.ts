import type { InternalCommStore } from '../internal-comm/store.js';
import type { MailboxService } from './service.js';

/**
 * Zgodnosc z internal-comm: odbiorcy skrzynki zostaja uczestnikami watku. Dostaja tylko osoby z co
 * najmniej odczytem; uczestnictwo nie daje agentowi prawa publikacji inaczej niz przez intent.*
 * (agent nie publikuje cmd.*, te wystawia wylacznie policy-engine).
 */
export async function addMailboxToThread(
  deps: { store: InternalCommStore; mailboxes: MailboxService },
  threadId: string,
  mailboxId: string,
): Promise<number> {
  const rs = await deps.mailboxes.recipients(mailboxId);
  for (const r of rs) await deps.store.addParticipant(threadId, { kind: r.kind, id: r.id });
  return rs.length;
}
