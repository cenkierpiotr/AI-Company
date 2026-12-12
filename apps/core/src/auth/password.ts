import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

// Hasła: argon2id (RFC 9106, profil niskopamięciowy OWASP: m=19456 KiB, t=2, p=1), format PHC.
export interface ArgonParams {
  memory: number; // KiB
  passes: number;
}
export const DEFAULT_ARGON: ArgonParams = { memory: 19456, passes: 2 };
const SALT_LEN = 16;
const TAG_LEN = 32;
const PHC_RE = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=1\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

const b64 = (b: Buffer): string => b.toString('base64').replace(/=+$/, '');

function derive(password: string, salt: Buffer, p: ArgonParams, tagLength: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      { message: password, nonce: salt, parallelism: 1, tagLength, memory: p.memory, passes: p.passes },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
}

export async function hashPassword(password: string, params: ArgonParams = DEFAULT_ARGON): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const tag = await derive(password, salt, params, TAG_LEN);
  return `$argon2id$v=19$m=${params.memory},t=${params.passes},p=1$${b64(salt)}$${b64(tag)}`;
}

// Nigdy nie rzuca: zepsuty lub obcy hash to po prostu false.
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const m = PHC_RE.exec(hash);
  if (!m) return false;
  try {
    const expected = Buffer.from(m[4] as string, 'base64');
    const salt = Buffer.from(m[3] as string, 'base64');
    const got = await derive(password, salt, { memory: Number(m[1]), passes: Number(m[2]) }, expected.length);
    return got.length === expected.length && timingSafeEqual(got, expected);
  } catch {
    return false;
  }
}

export function needsRehash(hash: string, target: ArgonParams = DEFAULT_ARGON): boolean {
  const m = PHC_RE.exec(hash);
  if (!m) return true;
  return Number(m[1]) < target.memory || Number(m[2]) < target.passes;
}
