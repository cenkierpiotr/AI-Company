import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  ApprovalCodeService, ChatOpsApproval, InMemoryCodeStore, InMemoryCredentialStore, InMemorySubscriptionStore,
  WebAuthnVerifier, registerChatOpsRoutes,
} from '../../src/chatops/index.js';
import { InMemoryInboxStore } from '../../src/inbox/index.js';
import { FakeClock } from '@acos/testing';

const RP_ID = 'acos.example';
const ORIGIN = 'https://acos.example';
const PERSON = '11111111-1111-4111-8111-111111111111';
const b64u = (b: Buffer | Uint8Array): string => Buffer.from(b).toString('base64url');

function cose(pub: KeyObject): Buffer {
  const jwk = pub.export({ format: 'jwk' }) as { x: string; y: string };
  return Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from([0x22, 0x58, 0x20]),
    Buffer.from(jwk.y, 'base64url'),
  ]);
}

/** Odpowiedz rejestracji z attestation "none" (UP+UV+AT). */
function registration(challenge: string, credId: string) {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const id = Buffer.from(credId);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(id.length);
  const authData = Buffer.concat([
    createHash('sha256').update(RP_ID).digest(), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), len, id, cose(publicKey),
  ]);
  const al = Buffer.alloc(2);
  al.writeUInt16BE(authData.length);
  const att = Buffer.concat([
    Buffer.from([0xa3, 0x63]), Buffer.from('fmt'), Buffer.from([0x64]), Buffer.from('none'),
    Buffer.from([0x67]), Buffer.from('attStmt'), Buffer.from([0xa0]),
    Buffer.from([0x68]), Buffer.from('authData'), Buffer.from([0x59]), al, authData,
  ]);
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin: ORIGIN }));
  return {
    id: b64u(id), rawId: b64u(id), type: 'public-key', clientExtensionResults: {},
    response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(att) },
  };
}

describe('rejestracja WebAuthn', () => {
  it('opcje wymagaja UV, rejestracja zapisuje klucz, wyzwanie jest jednorazowe', async () => {
    const store = new InMemoryCredentialStore();
    const v = new WebAuthnVerifier({ store, rpId: RP_ID, origin: ORIGIN });
    const opts = (await v.registrationOptions(PERSON)) as { challenge: string; authenticatorSelection: { userVerification: string } };
    expect(opts.authenticatorSelection.userVerification).toBe('required');
    const resp = registration(opts.challenge, 'cred-new');
    expect(await v.verifyRegistration(PERSON, resp)).toBe(true);
    expect((await store.listFor(PERSON)).map((c) => c.credentialId)).toEqual([b64u(Buffer.from('cred-new'))]);
    expect(await v.verifyRegistration(PERSON, resp)).toBe(false);
  });

  it('odrzuca: brak wyzwania, zle wyzwanie, wygasle wyzwanie', async () => {
    let t = 1_000_000;
    const v = new WebAuthnVerifier({ store: new InMemoryCredentialStore(), rpId: RP_ID, origin: ORIGIN, now: () => t });
    expect(await v.verifyRegistration(PERSON, registration('x', 'c1'))).toBe(false);
    await v.registrationOptions(PERSON);
    expect(await v.verifyRegistration(PERSON, registration(b64u(Buffer.from('zle')), 'c2'))).toBe(false);
    const o = (await v.registrationOptions(PERSON)) as { challenge: string };
    t += 6 * 60_000;
    expect(await v.verifyRegistration(PERSON, registration(o.challenge, 'c3'))).toBe(false);
  });
});

describe('trasy rejestracji WebAuthn', () => {
  async function app(withWebauthn: boolean) {
    const clock = new FakeClock(new Date('2026-12-01T08:00:00Z'));
    const store = new InMemoryCredentialStore();
    const webauthn = withWebauthn ? new WebAuthnVerifier({ store, rpId: RP_ID, origin: ORIGIN }) : undefined;
    const approval = new ChatOpsApproval({
      clock, inbox: new InMemoryInboxStore(clock),
      codes: new ApprovalCodeService({ clock, store: new InMemoryCodeStore(), pepper: 'p'.repeat(40) }),
      secondFactor: { verify: async () => false }, amountThresholdMinor: 100_000,
    });
    const a = Fastify({ logger: false });
    registerChatOpsRoutes(a, {
      approval, subs: new InMemorySubscriptionStore(), ...(webauthn ? { webauthn } : {}),
      authenticate: async (req) => (req.headers['x-user'] ? { id: PERSON, role: 'viewer' } : undefined),
    });
    return { a, store };
  }
  const h = { 'x-user': '1' };
  it('401 bez sesji, 404 bez konfiguracji, 400 przy zlym ciele', async () => {
    const off = await app(false);
    expect((await off.a.inject({ method: 'POST', url: '/api/v1/chatops/webauthn/register/options' })).statusCode).toBe(401);
    expect((await off.a.inject({ method: 'POST', url: '/api/v1/chatops/webauthn/register/options', headers: h })).statusCode).toBe(404);
    const on = await app(true);
    expect((await on.a.inject({ method: 'POST', url: '/api/v1/chatops/webauthn/register/verify', headers: h, payload: {} })).statusCode).toBe(400);
  });
  it('przebieg: options potem verify zapisuje klucz (204)', async () => {
    const { a, store } = await app(true);
    const o = await a.inject({ method: 'POST', url: '/api/v1/chatops/webauthn/register/options', headers: h });
    expect(o.statusCode).toBe(200);
    const { challenge } = o.json() as { challenge: string };
    const v = await a.inject({ method: 'POST', url: '/api/v1/chatops/webauthn/register/verify', headers: h, payload: { credential: registration(challenge, 'cred-r') } });
    expect(v.statusCode).toBe(204);
    expect(await store.listFor(PERSON)).toHaveLength(1);
  });
});
