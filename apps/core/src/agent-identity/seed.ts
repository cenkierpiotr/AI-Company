import { subjectIdFor, type CreateIdentityInput, type NewProfileVersion } from '@acos/db';
import { generateIdentities, type Gender, type SyntheticIdentity } from './seed-data.js';

// Port zapisu tozsamosci (adapter Postgres w seed-cli.ts, w testach fake bez bazy).
export interface IdentitySeedPort {
  /** Zwraca tozsamosc po agent_id (uuid) albo undefined. hasProfile = ma co najmniej jedna wersje profilu. */
  find(agentUuid: string): Promise<{ id: string; hasProfile: boolean } | undefined>;
  /** Zapewnia wiersze people(kind=agent) i agent_worker_profiles wymagane przez FK agent_identities.agent_id. */
  ensureAgent(agentUuid: string): Promise<void>;
  create(input: CreateIdentityInput): Promise<{ id: string }>;
  addProfileVersion(identityId: string, p: NewProfileVersion): Promise<unknown>;
}

// Stabilny agent_id (UUID v5) dla etykiety agent-NNNN. Dane syntetyczne, wiec przewidywalny identyfikator jest dopuszczalny.
export const agentUuidFor = (label: string): string => subjectIdFor('acos_seed_agent', label);

export interface SeedReport {
  created: number;
  skipped: number;
  profilesAdded: number;
  /** identity_id -> 'K' | 'M' dla wszystkich N agentow (nowych i istniejacych), gotowe do photos:import --genders */
  genders: Record<string, Gender>;
}

export async function seedIdentities(
  port: IdentitySeedPort,
  count: number,
  onProgress?: (done: number, total: number) => void,
  identities: SyntheticIdentity[] = generateIdentities(count),
): Promise<SeedReport> {
  const rep: SeedReport = { created: 0, skipped: 0, profilesAdded: 0, genders: {} };
  let done = 0;
  for (const s of identities) {
    const agentUuid = agentUuidFor(s.label);
    let existing = await port.find(agentUuid);
    if (existing) {
      rep.skipped++;
    } else {
      await port.ensureAgent(agentUuid);
      const c = await port.create({ agentId: agentUuid, firstName: s.firstName, lastName: s.lastName, email: s.email });
      existing = { id: c.id, hasProfile: false };
      rep.created++;
    }
    // Wznowienie po przerwaniu: tozsamosc bez profilu dostaje wersje 1 (profil ma tylko jedna wersje z seeda).
    if (!existing.hasProfile) {
      await port.addProfileVersion(existing.id, { jobTitle: s.jobTitle, style: s.style });
      rep.profilesAdded++;
    }
    rep.genders[existing.id] = s.gender;
    done++;
    if (onProgress && done % 100 === 0) onProgress(done, identities.length);
  }
  return rep;
}
