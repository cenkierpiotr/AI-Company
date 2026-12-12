import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InMemoryCredentialStore, WebAuthnVerifier } from '../../src/chatops/webauthn.js';

const RP_ID = 'acos.example';
const ORIGIN = 'https://acos.example';
const PERSON = '11111111-1111-4111-8111-111111111111';
const HASH = 'ab'.repeat(32);

const b64u = (b: Buffer | Uint8Array): string => Buffer.from(b).toString('base64url');

/** COSE_Key ES256 (kty 2, alg -7, crv 1) zakodowany jako CBOR. */
function coseEs256(pub: KeyObject): Buffer {
  const jwk = pub.export({ format: 'jwk' }) as { x: string; y: string };
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  return Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    x,
    Buffer.from([0x22, 0x58, 0x20]),
    y,
  ]);
}

function assertion(opts: { priv: KeyObject; challengeHash: string; counter: number; origin?: string }) {
  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: 'webauthn.get',
      challenge: b64u(Buffer.from(opts.challengeHash, 'hex')),
      origin: opts.origin ?? ORIGIN,
    }),
  );
  const rpIdHash = createHash('sha256').update(RP_ID).digest();
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(opts.counter);
  const authenticatorData = Buffer.concat([rpIdHash, Buffer.from([0x05]), counter]); // UP + UV
  const signedData = Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJSON).digest()]);
  const signature = sign('sha256', signedData, opts.priv);
  return {
    id: 'cred-1',
    rawId: 'cred-1',
    type: 'public-key',
    clientExtensionResults: {},
    response: {
      clientDataJSON: b64u(clientDataJSON),
      authenticatorData: b64u(authenticatorData),
      signature: b64u(signature),
    },
  };
}

async function setup() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const store = new InMemoryCredentialStore();
  await store.add({ personId: PERSON, credentialId: 'cred-1', publicKey: coseEs256(publicKey), counter: 0, transports: [] });
  const v = new WebAuthnVerifier({ store, rpId: RP_ID, origin: ORIGIN });
  return { v, store, privateKey };
}

describe('WebAuthnVerifier: challenge = payload_hash', () => {
  it('przyjmuje asercje podpisana dla tego payload_hash i podbija licznik', async () => {
    const { v, store, privateKey } = await setup();
    expect(await v.verify(PERSON, HASH, assertion({ priv: privateKey, challengeHash: HASH, counter: 1 }))).toBe(true);
    expect((await store.get('cred-1'))?.counter).toBe(1);
  });

  it('odrzuca asercje podpisana dla innego payload_hash', async () => {
    const { v, privateKey } = await setup();
    const other = 'cd'.repeat(32);
    expect(await v.verify(PERSON, HASH, assertion({ priv: privateKey, challengeHash: other, counter: 1 }))).toBe(false);
  });

  it('odrzuca zly origin, powtorzony licznik (replay) i cudze poswiadczenie', async () => {
    const { v, privateKey } = await setup();
    expect(await v.verify(PERSON, HASH, assertion({ priv: privateKey, challengeHash: HASH, counter: 1, origin: 'https://evil.example' }))).toBe(false);
    expect(await v.verify(PERSON, HASH, assertion({ priv: privateKey, challengeHash: HASH, counter: 2 }))).toBe(true);
    expect(await v.verify(PERSON, HASH, assertion({ priv: privateKey, challengeHash: HASH, counter: 2 }))).toBe(false);
    expect(await v.verify('22222222-2222-4222-8222-222222222222', HASH, assertion({ priv: privateKey, challengeHash: HASH, counter: 3 }))).toBe(false);
  });

  it('odrzuca smieci zamiast asercji bez wyjatku', async () => {
    const { v } = await setup();
    expect(await v.verify(PERSON, HASH, { id: 'cred-1' })).toBe(false);
    expect(await v.verify(PERSON, HASH, null)).toBe(false);
  });
});
