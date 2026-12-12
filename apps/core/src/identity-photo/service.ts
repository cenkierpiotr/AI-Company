import { randomUUID } from 'node:crypto';
import { OmniusClient, OmniusUnavailableError } from './omnius-client.js';
import type { PhotoStatus, PhotoStore } from './store.js';

export const PHOTO_PROMPT_PREFIX = 'Portret zawodowy, neutralne tlo, fikcyjna osoba (nie istniejaca w rzeczywistosci). ';

// Zlecenie zdjecia. Awaria Omniusa nie blokuje modulu: zapis fallback (awatar neutralny z etykieta AI).
export async function requestAgentPhoto(
  deps: { client: OmniusClient; store: PhotoStore },
  input: { identityId: string; roleHint: string },
): Promise<{ jobId: string; status: PhotoStatus }> {
  try {
    const { jobId } = await deps.client.requestPhoto({
      prompt: PHOTO_PROMPT_PREFIX + input.roleHint,
      correlationId: randomUUID(),
    });
    await deps.store.create({ jobId, identityId: input.identityId });
    return { jobId, status: 'requested' };
  } catch (e) {
    if (!(e instanceof OmniusUnavailableError) && !(e instanceof TypeError)) throw e;
    const jobId = `fallback-${randomUUID()}`;
    await deps.store.create({ jobId, identityId: input.identityId, status: 'fallback' });
    return { jobId, status: 'fallback' };
  }
}
