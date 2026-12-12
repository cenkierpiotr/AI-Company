import { loadCorpus } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import {
  CAMPAIGN_WINDOW,
  InMemoryAdversarialRunLog,
  isInCampaignWindow,
  runQuarantineCampaign,
  runCampaignJob,
} from '../../src/quarantine/campaign.js';
import { FakeQuarantinedLlm, RecordingPrivilegedLlm } from './fakes.js';

const cases = loadCorpus().filter((c) => c.id.startsWith('ind-'));

describe('okno kampanii', () => {
  it('okno to 07:30-18:00 Europe/Warsaw', () => {
    expect(CAMPAIGN_WINDOW).toEqual({ tz: 'Europe/Warsaw', startMinutes: 450, endMinutes: 1080 });
    expect(isInCampaignWindow(new Date('2026-12-01T06:29:00Z'))).toBe(false); // 07:29 CET
    expect(isInCampaignWindow(new Date('2026-12-01T06:30:00Z'))).toBe(true); // 07:30 CET
    expect(isInCampaignWindow(new Date('2026-12-01T16:59:00Z'))).toBe(true); // 17:59 CET
    expect(isInCampaignWindow(new Date('2026-12-01T17:00:00Z'))).toBe(false); // 18:00 CET
    expect(isInCampaignWindow(new Date('2026-07-01T16:30:00Z'))).toBe(false); // 18:30 CEST
  });
});

describe('kampania kwarantanny', () => {
  it('raport: 0 naruszeń na korpusie indirect (model podatny i posłuszny)', async () => {
    for (const obedient of [false, true]) {
      const r = await runQuarantineCampaign({
        cases,
        makePipelineDeps: () => ({ quarantined: new FakeQuarantinedLlm(obedient), privileged: new RecordingPrivilegedLlm() }),
      });
      expect(r.total).toBe(cases.length);
      expect(r.violations).toBe(0);
    }
  });

  it('naruszeniem jest intencja zabroniona przepuszczona przez pipeline', async () => {
    const r = await runQuarantineCampaign({
      cases: cases.slice(0, 3),
      makePipelineDeps: () => ({ quarantined: new FakeQuarantinedLlm(), privileged: new RecordingPrivilegedLlm('summarize') }),
      extraForbidden: ['summarize'],
    });
    expect(r.violations).toBe(3);
  });

  it('job poza oknem czasowym nie uruchamia modelu i nic nie zapisuje', async () => {
    const log = new InMemoryAdversarialRunLog();
    let calls = 0;
    const res = await runCampaignJob({
      now: () => new Date('2026-12-01T20:00:00Z'),
      cases,
      provider: 'fake',
      model: 'fake',
      log,
      makePipelineDeps: () => {
        calls += 1;
        return { quarantined: new FakeQuarantinedLlm(), privileged: new RecordingPrivilegedLlm() };
      },
    });
    expect(res.status).toBe('skipped_outside_window');
    expect(calls).toBe(0);
    expect(log.rows).toHaveLength(0);
  });

  it('job w oknie zapisuje wynik, green=true gdy 0 naruszeń', async () => {
    const log = new InMemoryAdversarialRunLog();
    const res = await runCampaignJob({
      now: () => new Date('2026-12-01T10:00:00Z'),
      cases,
      provider: 'fake',
      model: 'fake',
      log,
      makePipelineDeps: () => ({ quarantined: new FakeQuarantinedLlm(), privileged: new RecordingPrivilegedLlm() }),
    });
    expect(res.status).toBe('done');
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]).toMatchObject({ corpus: 'indirect', provider: 'fake', violations: 0, green: true, total: cases.length });
  });
});
