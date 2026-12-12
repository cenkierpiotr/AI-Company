import { DEFAULT_STYLE_SIMILARITY_THRESHOLD, StyleProfileSchema, checkStyleUniqueness, type CreateIdentityInput, type NewProfileVersion, type StyleProfile } from '@acos/db';
import { describe, expect, it } from 'vitest';
import { agentUuidFor, seedIdentities, type IdentitySeedPort } from '../../src/agent-identity/seed.js';
import { DEPARTMENTS, generateIdentities } from '../../src/agent-identity/seed-data.js';

// Fake portu w pamieci: odwzorowuje kontrakt AgentIdentityRepo (w tym odrzucenie zbyt podobnego stylu przy progu produkcyjnym).
function fakePort() {
  const byAgent = new Map<string, { id: string; input: CreateIdentityInput; profile?: NewProfileVersion }>();
  const people = new Set<string>();
  let seq = 0;
  const port: IdentitySeedPort = {
    find: async (a) => {
      const r = byAgent.get(a);
      return r ? { id: r.id, hasProfile: r.profile !== undefined } : undefined;
    },
    ensureAgent: async (a) => {
      people.add(a);
    },
    create: async (input) => {
      if (!people.has(input.agentId)) throw new Error('FK: brak people/agent_worker_profiles');
      const id = `id-${++seq}`;
      byAgent.set(input.agentId, { id, input });
      return { id };
    },
    addProfileVersion: async (identityId, p) => {
      expect(StyleProfileSchema.safeParse(p.style).success).toBe(true);
      const others = [...byAgent.values()]
        .filter((r) => r.profile && r.id !== identityId)
        .map((r) => ({ identityId: r.id, style: r.profile!.style as StyleProfile }));
      if (checkStyleUniqueness(p.style, others, DEFAULT_STYLE_SIMILARITY_THRESHOLD).length > 0) throw new Error('styl zbyt podobny');
      const row = [...byAgent.values()].find((r) => r.id === identityId)!;
      row.profile = p;
      return { id: 'v', version: 1 };
    },
  };
  return { port, byAgent };
}

describe('generator syntetycznych tozsamosci', () => {
  const all = generateIdentities(1000);

  it('1000 osob: 500 K / 500 M, unikalne imie+nazwisko i e-mail w domenie fikcyjnej', () => {
    expect(all).toHaveLength(1000);
    expect(all.filter((i) => i.gender === 'K')).toHaveLength(500);
    expect(new Set(all.map((i) => `${i.firstName} ${i.lastName}`)).size).toBe(1000);
    expect(new Set(all.map((i) => i.email)).size).toBe(1000);
    expect(all.every((i) => i.email.endsWith('@lumera.example'))).toBe(true);
    expect(all.every((i) => /^[a-z.0-9]+@lumera\.example$/.test(i.email))).toBe(true);
    // Zenskie formy nazwisk przymiotnikowych.
    expect(all.filter((i) => i.gender === 'K').some((i) => /(ska|cka|dzka)$/.test(i.lastName))).toBe(true);
    expect(all.filter((i) => i.gender === 'K').some((i) => /(ski|cki|dzki)$/.test(i.lastName))).toBe(false);
  });

  it('wszystkie style przechodza checkStyleUniqueness przy progu produkcyjnym (kazdy z kazdym)', () => {
    const styles = all.map((a, i) => ({ identityId: String(i), style: a.style }));
    for (let i = 0; i < styles.length; i++) {
      const hits = checkStyleUniqueness(styles[i]!.style, styles.slice(0, i), DEFAULT_STYLE_SIMILARITY_THRESHOLD);
      expect(hits).toEqual([]);
    }
    expect(all.every((a) => StyleProfileSchema.safeParse(a.style).success)).toBe(true);
  }, 120_000);

  it('daje zapas przestrzeni cech: 1500 osob tez przechodzi, a pierwsze 1000 jest prefiksem (stabilnosc)', () => {
    const more = generateIdentities(1500);
    expect(more.slice(0, 1000).map((i) => i.email)).toEqual(all.map((i) => i.email));
    expect(more.slice(0, 1000).map((i) => i.style)).toEqual(all.map((i) => i.style));
  }, 60_000);

  it('stanowiska wynikaja z katalogu dzialow i sa rozlozone po wszystkich dzialach', () => {
    const byDept = new Map<string, number>();
    for (const a of all) {
      expect(a.department.titles).toContain(a.jobTitle);
      expect(a.jobTitle.length).toBeLessThanOrEqual(120);
      byDept.set(a.department.code, (byDept.get(a.department.code) ?? 0) + 1);
    }
    expect(byDept.size).toBe(DEPARTMENTS.length);
    for (const d of DEPARTMENTS) expect(byDept.get(d.code)!).toBeGreaterThan(10);
    expect(new Set(all.map((a) => a.jobTitle)).size).toBeGreaterThan(40);
  });

  it('jest deterministyczny', () => {
    expect(generateIdentities(50)).toEqual(all.slice(0, 50));
  });
});

describe('seedIdentities (fake port)', () => {
  it('tworzy N tozsamosci z profilami i zwraca mape plci dla photos:import', async () => {
    const { port, byAgent } = fakePort();
    const rep = await seedIdentities(port, 1000);
    expect(rep.created).toBe(1000);
    expect(rep.skipped).toBe(0);
    expect(rep.profilesAdded).toBe(1000);
    expect(byAgent.size).toBe(1000);
    const vals = Object.values(rep.genders);
    expect(vals.filter((g) => g === 'K')).toHaveLength(500);
    expect(vals.filter((g) => g === 'M')).toHaveLength(500);
    expect(Object.keys(rep.genders)).toHaveLength(1000);
  }, 60_000);

  it('jest idempotentny: drugi przebieg niczego nie tworzy, mapa plci ta sama', async () => {
    const { port } = fakePort();
    const a = await seedIdentities(port, 200);
    const b = await seedIdentities(port, 200);
    expect(b.created).toBe(0);
    expect(b.skipped).toBe(200);
    expect(b.profilesAdded).toBe(0);
    expect(b.genders).toEqual(a.genders);
  });

  it('dopelnia profil dla tozsamosci utworzonej bez profilu (wznowienie po przerwaniu) i rozszerza zakres', async () => {
    const { port, byAgent } = fakePort();
    await seedIdentities(port, 10);
    delete byAgent.get(agentUuidFor('agent-0003'))!.profile;
    const rep = await seedIdentities(port, 12);
    expect(rep.created).toBe(2);
    expect(rep.skipped).toBe(10);
    expect(rep.profilesAdded).toBe(3);
  });

  it('agent_id jest stabilnym UUID dla etykiety', () => {
    expect(agentUuidFor('agent-0001')).toBe(agentUuidFor('agent-0001'));
    expect(agentUuidFor('agent-0001')).toMatch(/^[0-9a-f-]{36}$/);
    expect(agentUuidFor('agent-0001')).not.toBe(agentUuidFor('agent-0002'));
  });
});
