import { FakeClock } from '@acos/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { ChatOpsApproval, type SecondFactorVerifier } from '../../src/chatops/approval.js';
import { ApprovalCodeService, InMemoryCodeStore } from '../../src/chatops/codes.js';
import { payloadHash } from '../../src/chatops/payload-hash.js';
import { InMemoryInboxStore } from '../../src/inbox/store.js';

const T0 = new Date('2026-12-01T09:00:00Z');
const PEPPER = 'test-pepper-0123456789abcdef0123456789';
const WHO = '11111111-1111-4111-8111-111111111111';
const TEN_MIN = 10 * 60_000;

class StubSecondFactor implements SecondFactorVerifier {
  calls: { personId: string; hash: string }[] = [];
  constructor(public ok: boolean) {}
  async verify(personId: string, hash: string): Promise<boolean> {
    this.calls.push({ personId, hash });
    return this.ok;
  }
}

async function setup(item: { type: string; payload: Record<string, unknown>; preview?: boolean }) {
  const clock = new FakeClock(T0);
  const inbox = new InMemoryInboxStore(clock);
  await inbox.enqueue({
    intentId: 'i-1',
    agentId: null,
    type: item.type,
    requiresContentPreview: item.preview ?? false,
    taint: 'trusted',
    payload: item.payload,
  } as never);
  const rec = (await inbox.list({ limit: 5 }))[0]!;
  const draft = (await inbox.draft(rec.id))!;
  const codes = new ApprovalCodeService({ clock, store: new InMemoryCodeStore(), pepper: PEPPER });
  const factor = new StubSecondFactor(true);
  const chatops = new ChatOpsApproval({ clock, inbox, codes, secondFactor: factor, amountThresholdMinor: 100_000 });
  return { clock, inbox, rec, draft, codes, factor, chatops, hash: payloadHash(draft) };
}

describe('payloadHash', () => {
  it('jest stabilny wzgledem kolejnosci kluczy i zalezny od tresci', () => {
    const a = payloadHash({ type: 't', taint: 'trusted', payload: { a: 1, b: { c: 2, d: 3 } } });
    const b = payloadHash({ type: 't', taint: 'trusted', payload: { b: { d: 3, c: 2 }, a: 1 } });
    const c = payloadHash({ type: 't', taint: 'trusted', payload: { a: 2, b: { c: 2, d: 3 } } });
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe('ChatOps: zatwierdzenie kodem', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    ctx = await setup({ type: 'intent.email.send', payload: { to: 'x', body: 'czesc' } });
  });

  it('poprawny kod i zgodny payload_hash zatwierdza pozycje (bez drugiego czynnika ponizej progu)', async () => {
    const { code } = await ctx.chatops.requestCode(ctx.rec.id);
    const r = await ctx.chatops.approve({ approvalId: ctx.rec.id, approverId: WHO, code, shownPayloadHash: ctx.hash });
    expect(r.ok).toBe(true);
    expect((await ctx.inbox.get(ctx.rec.id))?.status).toBe('approved_draft');
    expect(ctx.factor.calls).toHaveLength(0);
  });

  it('odrzuca zly payload_hash (wyswietlony inny niz aktualny) i nie zatwierdza', async () => {
    const { code } = await ctx.chatops.requestCode(ctx.rec.id);
    const r = await ctx.chatops.approve({ approvalId: ctx.rec.id, approverId: WHO, code, shownPayloadHash: 'a'.repeat(64) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('CONFLICT');
    expect((await ctx.inbox.get(ctx.rec.id))?.status).toBe('pending');
  });

  it('odrzuca, gdy szkic zmienil sie po wydaniu kodu (kod zwiazany z payload_hash)', async () => {
    const { code } = await ctx.chatops.requestCode(ctx.rec.id);
    const r = await ctx.chatops.approve({
      approvalId: ctx.rec.id,
      approverId: WHO,
      code,
      shownPayloadHash: payloadHash({ type: 'intent.email.send', taint: 'trusted', payload: { to: 'x', body: 'INNA' } }),
    });
    expect(r.ok).toBe(false);
    expect((await ctx.inbox.get(ctx.rec.id))?.status).toBe('pending');
  });

  it('kod wygasa po 10 minutach', async () => {
    const { code } = await ctx.chatops.requestCode(ctx.rec.id);
    ctx.clock.advance(TEN_MIN + 1);
    const r = await ctx.chatops.approve({ approvalId: ctx.rec.id, approverId: WHO, code, shownPayloadHash: ctx.hash });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('FORBIDDEN');
    expect((await ctx.inbox.get(ctx.rec.id))?.status).toBe('pending');
  });

  it('kod jeszcze dziala tuz przed uplywem 10 minut', async () => {
    const { code } = await ctx.chatops.requestCode(ctx.rec.id);
    ctx.clock.advance(TEN_MIN - 1);
    const r = await ctx.chatops.approve({ approvalId: ctx.rec.id, approverId: WHO, code, shownPayloadHash: ctx.hash });
    expect(r.ok).toBe(true);
  });

  it('kod jest jednorazowy i niepoprawny kod jest odrzucony', async () => {
    const { code } = await ctx.chatops.requestCode(ctx.rec.id);
    const bad = await ctx.chatops.approve({ approvalId: ctx.rec.id, approverId: WHO, code: 'ZZZZZZZZ', shownPayloadHash: ctx.hash });
    expect(bad.ok).toBe(false);
    const first = await ctx.chatops.approve({ approvalId: ctx.rec.id, approverId: WHO, code, shownPayloadHash: ctx.hash });
    expect(first.ok).toBe(true);
    const again = await ctx.chatops.approve({ approvalId: ctx.rec.id, approverId: WHO, code, shownPayloadHash: ctx.hash });
    expect(again.ok).toBe(false);
  });

  it('kod wydany dla innej pozycji nie dziala', async () => {
    const other = await setup({ type: 'intent.email.send', payload: { to: 'y' } });
    const { code } = await other.chatops.requestCode(other.rec.id);
    const r = await ctx.chatops.approve({ approvalId: ctx.rec.id, approverId: WHO, code, shownPayloadHash: ctx.hash });
    expect(r.ok).toBe(false);
  });
});

describe('ChatOps: drugi czynnik powyzej progu', () => {
  it('pozycja powyzej progu kwoty wymaga WebAuthn: bez asercji APPROVAL_REQUIRED, a kod nie jest spalony', async () => {
    const c = await setup({ type: 'intent.email.send', payload: { amount_minor: 250_000 } });
    const { code } = await c.chatops.requestCode(c.rec.id);
    const no = await c.chatops.approve({ approvalId: c.rec.id, approverId: WHO, code, shownPayloadHash: c.hash });
    expect(no.ok).toBe(false);
    if (!no.ok) expect(no.error.code).toBe('APPROVAL_REQUIRED');
    const yes = await c.chatops.approve({ approvalId: c.rec.id, approverId: WHO, code, shownPayloadHash: c.hash, assertion: { id: 'x' } });
    expect(yes.ok).toBe(true);
    expect(c.factor.calls).toEqual([{ personId: WHO, hash: c.hash }]);
  });

  it('niepoprawna asercja WebAuthn jest odrzucona', async () => {
    const c = await setup({ type: 'intent.email.send', payload: { amount_minor: 250_000 } });
    c.factor.ok = false;
    const { code } = await c.chatops.requestCode(c.rec.id);
    const r = await c.chatops.approve({ approvalId: c.rec.id, approverId: WHO, code, shownPayloadHash: c.hash, assertion: { id: 'x' } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('FORBIDDEN');
    expect((await c.inbox.get(c.rec.id))?.status).toBe('pending');
  });

  it('strefa critical (platnosc) zawsze wymaga drugiego czynnika, nawet bez kwoty', async () => {
    const c = await setup({ type: 'intent.payment.transfer', payload: { memo: 'x' } });
    const { code } = await c.chatops.requestCode(c.rec.id);
    const r = await c.chatops.approve({ approvalId: c.rec.id, approverId: WHO, code, shownPayloadHash: c.hash });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('APPROVAL_REQUIRED');
  });

  it('kwota rowna progowi nie wymaga drugiego czynnika (powyzej progu = ostro wieksza)', async () => {
    const c = await setup({ type: 'intent.email.send', payload: { amount_minor: 100_000 } });
    const { code } = await c.chatops.requestCode(c.rec.id);
    const r = await c.chatops.approve({ approvalId: c.rec.id, approverId: WHO, code, shownPayloadHash: c.hash });
    expect(r.ok).toBe(true);
  });
});
