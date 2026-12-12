import { describe, expect, it } from 'vitest';
import { AgentIdentityRepo } from '../src/repos/agent-identity.js';
import type { StyleProfile } from '../src/identity/style.js';

// Fake postgres.Sql w pamieci: obsluguje wylacznie zapytania uzywane przez addProfileVersion.
interface Ver { id: string; identity_id: string; version: number; is_active: boolean }
interface Sty { version_id: string; style: StyleProfile }

function makeFake() {
  const identities = new Set<string>(['id-a', 'id-b']);
  const versions: Ver[] = [];
  const styles: Sty[] = [];
  let seq = 0;
  const run = async (text: string, v: unknown[]): Promise<unknown[]> => {
    if (text.includes('FROM agent_identities')) return identities.has(String(v[0])) ? [{ id: v[0] }] : [];
    if (text.includes('JOIN agent_profile_style')) {
      return versions
        .filter((x) => x.is_active && x.identity_id !== String(v[0]))
        .map((x) => {
          const s = styles.find((y) => y.version_id === x.id)!.style;
          return {
            identity_id: x.identity_id, role_code: s.roleCode, tone: s.tone, traits: s.traits,
            phrases: s.phrases, formality: String(s.formality), avg_sentence_words: s.avgSentenceWords,
          };
        });
    }
    if (text.includes('MAX(version)')) {
      return [{ next: Math.max(0, ...versions.filter((x) => x.identity_id === String(v[0])).map((x) => x.version)) + 1 }];
    }
    if (text.includes('UPDATE agent_profile_versions')) {
      versions.filter((x) => x.identity_id === String(v[0]) && x.is_active).forEach((x) => (x.is_active = false));
      return [];
    }
    if (text.includes('INSERT INTO agent_profile_versions')) {
      const row = { id: `v${++seq}`, identity_id: String(v[0]), version: Number(v[1]), is_active: true };
      if (versions.some((x) => x.identity_id === row.identity_id && x.is_active)) throw new Error('uniq_active');
      versions.push(row);
      return [{ id: row.id }];
    }
    if (text.includes('INSERT INTO agent_profile_style')) {
      const [vid, role, tone, traits, phrases, formality, words] = v as [string, string, StyleProfile['tone'], string[], string[], number, number];
      styles.push({ version_id: vid, style: { roleCode: role, tone, traits, phrases, formality, avgSentenceWords: words } });
      return [];
    }
    throw new Error(`nieobslugiwane: ${text}`);
  };
  const tag = (s: TemplateStringsArray, ...v: unknown[]) => run(s.join('?'), v);
  const tx = Object.assign(tag, { json: (x: unknown) => x });
  const sql = Object.assign(tag, { begin: (cb: (t: typeof tx) => Promise<unknown>) => cb(tx) });
  return { sql: sql as never, versions };
}

const ania: StyleProfile = {
  roleCode: 'finance_analyst', tone: 'formal', traits: ['precyzyjna', 'ostrozna', 'rzeczowa'],
  phrases: ['zgodnie z ustaleniami'], formality: 0.9, avgSentenceWords: 22,
};
const bartek: StyleProfile = {
  roleCode: 'sales_rep', tone: 'warm', traits: ['energiczny', 'otwarty', 'zartobliwy'],
  phrases: ['swietna wiadomosc'], formality: 0.3, avgSentenceWords: 11,
};

describe('AgentIdentityRepo.addProfileVersion (in-memory)', () => {
  it('zapis nowej wersji tworzy wpis i podnosi wersje, poprzednia przestaje byc aktywna (OIC-T01)', async () => {
    const { sql, versions } = makeFake();
    const repo = new AgentIdentityRepo(sql, {} as never);
    expect((await repo.addProfileVersion('id-a', { jobTitle: 'Analityk', style: ania })).version).toBe(1);
    expect((await repo.addProfileVersion('id-a', { jobTitle: 'Starszy analityk', style: ania })).version).toBe(2);
    expect(versions.map((v) => [v.version, v.is_active])).toEqual([[1, false], [2, true]]);
  });

  it('nigdy dwie aktywne wersje tego samego agenta (OIC-T01)', async () => {
    const { sql, versions } = makeFake();
    const repo = new AgentIdentityRepo(sql, {} as never);
    for (let i = 0; i < 3; i++) await repo.addProfileVersion('id-a', { jobTitle: 'A', style: ania });
    expect(versions.filter((v) => v.is_active)).toHaveLength(1);
  });

  it('profil powyzej progu podobienstwa jest odrzucany bledem walidacji (OIC-T02)', async () => {
    const { sql, versions } = makeFake();
    const repo = new AgentIdentityRepo(sql, {} as never);
    await repo.addProfileVersion('id-a', { jobTitle: 'A', style: ania });
    await expect(repo.addProfileVersion('id-b', { jobTitle: 'B', style: ania })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(versions).toHaveLength(1);
  });

  it('profil ponizej progu konczy sie sukcesem, prog konfigurowalny (OIC-T02)', async () => {
    const { sql } = makeFake();
    const repo = new AgentIdentityRepo(sql, {} as never);
    await repo.addProfileVersion('id-a', { jobTitle: 'A', style: ania });
    await expect(repo.addProfileVersion('id-b', { jobTitle: 'B', style: bartek })).resolves.toMatchObject({ version: 1 });
    await expect(repo.addProfileVersion('id-b', { jobTitle: 'B', style: ania, similarityThreshold: 1.01 })).resolves.toMatchObject({ version: 2 });
  });
});
