import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { InMemoryAiLabelSettings } from '../../src/outbound/labeling.js';
import { registerAiLabelRoute } from '../../src/outbound/routes.js';
import type { AdminIdentity } from '../../src/safety/routes.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const admin: AdminIdentity = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' };

function build(who: AdminIdentity | undefined, enabled = true) {
  const app = Fastify();
  const settings = new InMemoryAiLabelSettings(enabled);
  const audit = new FakeAuditSink();
  registerAiLabelRoute(app, { reader: settings, writer: settings, audit, authenticate: async () => who });
  return { app, settings, audit };
}

const body = (over: Record<string, unknown> = {}) => ({
  enabled: false,
  confirm_acknowledged: true,
  reason: 'decyzja administratora',
  ...over,
});

// Trasa admina: wyłączenie etykiety nadawcy (AI) wymaga potwierdzenia ostrzeżenia prawnego (art. 50 AI Act).
describe('GET/POST /admin/ai-label', () => {
  it('401 bez uwierzytelnienia', async () => {
    const { app } = build(undefined);
    const g = await app.inject({ method: 'GET', url: '/admin/ai-label' });
    const p = await app.inject({ method: 'POST', url: '/admin/ai-label', payload: body() });
    expect(g.statusCode).toBe(401);
    expect(p.statusCode).toBe(401);
  });

  it.each(['viewer', 'approver'] as const)('403 dla roli %s', async (role) => {
    const { app, settings } = build({ id: admin.id, role });
    const g = await app.inject({ method: 'GET', url: '/admin/ai-label' });
    const p = await app.inject({ method: 'POST', url: '/admin/ai-label', payload: body() });
    expect(g.statusCode).toBe(403);
    expect(p.statusCode).toBe(403);
    expect(settings.enabled).toBe(true);
  });

  it('GET zwraca aktualny stan ustawienia', async () => {
    const { app } = build(admin);
    const res = await app.inject({ method: 'GET', url: '/admin/ai-label' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ enabled: true });
  });

  it('wyłączenie z potwierdzeniem: 200, zapis i wpis w audycie', async () => {
    const { app, settings, audit } = build(admin);
    const res = await app.inject({ method: 'POST', url: '/admin/ai-label', payload: body() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, enabled: false });
    expect(await settings.senderLabelEnabled()).toBe(false);
    const entry = audit.entries.find((e) => e.action === 'settings.ai_sender_label.set');
    expect(entry).toMatchObject({
      actor: { kind: 'human', id: admin.id },
      meta: { from_state: 'true', to_state: 'false', result: 'applied' },
    });
    expect(JSON.stringify(entry?.payload)).toContain('decyzja administratora');
  });

  it('wyłączenie bez potwierdzenia ostrzeżenia: 400, odrzucone i wpis w audycie', async () => {
    const { app, settings, audit } = build(admin);
    const res = await app.inject({ method: 'POST', url: '/admin/ai-label', payload: body({ confirm_acknowledged: false }) });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_FAILED');
    expect(await settings.senderLabelEnabled()).toBe(true);
    const entry = audit.entries.find((e) => e.action === 'settings.ai_sender_label.set');
    expect(entry?.meta).toMatchObject({ result: 'rejected', from_state: 'true', to_state: 'false' });
  });

  it('włączenie nie wymaga potwierdzenia ostrzeżenia', async () => {
    const { app, settings } = build(admin, false);
    const res = await app.inject({
      method: 'POST',
      url: '/admin/ai-label',
      payload: body({ enabled: true, confirm_acknowledged: false }),
    });
    expect(res.statusCode).toBe(200);
    expect(await settings.senderLabelEnabled()).toBe(true);
  });

  it.each([
    ['pusty powód', { reason: '' }],
    ['dodatkowe pole', { extra: 1 }],
    ['enabled nie jest boolean', { enabled: 'nie' }],
    ['confirm_acknowledged nie jest boolean', { confirm_acknowledged: 'tak' }],
  ])('400 dla: %s', async (_n, over) => {
    const { app, settings } = build(admin);
    const res = await app.inject({ method: 'POST', url: '/admin/ai-label', payload: body(over) });
    expect(res.statusCode).toBe(400);
    expect(await settings.senderLabelEnabled()).toBe(true);
  });
});
