import { describe, expect, it } from 'vitest';
import { verifyDraft, type CopyDraft } from '../../src/leadgen/copy-verifier.js';

const base: CopyDraft = {
  leadId: 'l1', authorModel: 'deepseek', body: 'x', basisLabel: 'legitimate_interest',
  recipient: 'a@b.pl', suppressed: false, claims: [{ text: 'ma 50 pracownikow', sourceRef: 'src1' }],
};
const known = new Set(['src1']);

describe('weryfikator szkicu', () => {
  it('twierdzenie ze zrodlem przechodzi, ale nadal wymaga zatwierdzenia czlowieka', () => {
    const r = verifyDraft(base, 'qwen', known);
    expect(r.zone).toBe('routine');
    expect(r.requiresHumanApproval).toBe(true);
    expect(r.autoSend).toBe(false);
  });
  it('twierdzenie bez zrodla lub z nieznanym zrodlem daje Wymaga uwagi', () => {
    expect(verifyDraft({ ...base, claims: [{ text: 'rosnie' }] }, 'qwen', known).zone).toBe('attention');
    expect(verifyDraft({ ...base, claims: [{ text: 'rosnie', sourceRef: 'zzz' }] }, 'qwen', known).zone).toBe('attention');
  });
  it('autor i weryfikator musza byc rozni; suppression podnosi uwage', () => {
    expect(verifyDraft(base, 'deepseek', known).zone).toBe('attention');
    expect(verifyDraft({ ...base, suppressed: true }, 'qwen', known).reasons.join()).toMatch(/suppression/);
  });
});
