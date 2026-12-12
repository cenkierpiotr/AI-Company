import { describe, expect, it } from 'vitest';
import { computeKpi } from '../../src/metrics/kpi.js';

describe('KPI lejka', () => {
  it('liczy wspolczynniki na danych syntetycznych', () => {
    const k = computeKpi({ leads: 100, drafted: 80, approved: 40, approvedUnedited: 30, sent: 40, replied: 4 }, 5000);
    expect(k).toEqual({ draftRate: 0.8, approvalRate: 0.5, approvalWithoutEditRate: 0.75, replyRate: 0.1, costPerLeadMinor: 50 });
  });
  it('dzielenie przez zero daje 0', () => {
    expect(computeKpi({ leads: 0, drafted: 0, approved: 0, approvedUnedited: 0, sent: 0, replied: 0 }, 10).costPerLeadMinor).toBe(0);
  });
});
