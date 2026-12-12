import { describe, expect, it } from 'vitest';
import { batchSummary, batchTotalMinor, buildBatchApproveBody, formatAmount, proposeUrl, type BatchProposalDto } from '../src/inbox/batch.js';

const items = [
  { approval_id: 'a1', amount_minor: 12345, vendor: 'X' },
  { approval_id: 'a2', amount_minor: 100000, vendor: 'Y' },
];
const rule = { id: 'r', intent_type: 'pay', max_amount_minor: 200000, whitelist: ['X', 'Y'] };

describe('batch (widok paczki)', () => {
  it('formatAmount: grosze i separator tysiecy', () => {
    expect(formatAmount(12345)).toBe('123,45 zł');
    expect(formatAmount(100000)).toBe('1 000,00 zł');
    expect(formatAmount(5)).toBe('0,05 zł');
    expect(formatAmount(-250)).toBe('-2,50 zł');
  });
  it('batchTotalMinor sumuje', () => {
    expect(batchTotalMinor(items)).toBe(112345);
    expect(batchTotalMinor([])).toBe(0);
  });
  it('proposeUrl koduje typ', () => {
    expect(proposeUrl('a&b=1')).toBe('/api/v1/inbox/batch?intent_type=a%26b%3D1');
  });
  it('buildBatchApproveBody pomija odznaczone', () => {
    expect(buildBatchApproveBody('pay', items, new Set(['a1']))).toEqual({ intent_type: 'pay', approval_ids: ['a2'] });
    expect(buildBatchApproveBody('pay', items, new Set()).approval_ids).toEqual(['a1', 'a2']);
  });
  it('batchSummary: brak reguly, pusta paczka, normalna', () => {
    expect(batchSummary({ rule: null, batch: [], exceptions: [] }, new Set())).toMatch(/Brak reguły/);
    const empty: BatchProposalDto = { rule, batch: [], exceptions: [{ approval_id: 'z', reason: 'kwota' }] };
    expect(batchSummary(empty, new Set())).toMatch(/Brak pozycji.*1/);
    const p: BatchProposalDto = { rule, batch: items, exceptions: [] };
    expect(batchSummary(p, new Set(['a1']))).toBe('Paczka: 1 z 2, razem 1 000,00 zł; wyjątki do ręcznej decyzji: 0.');
  });
});
