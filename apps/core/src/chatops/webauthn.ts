import {
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { randomBytes } from 'node:crypto';
import type { SecondFactorVerifier } from './approval.js';

export interface CredentialRow {
  personId: string;
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
}

/** Port magazynu poswiadczen (adapter Postgres na webauthn_credentials, migracja 0027). */
export interface CredentialStore {
  add(row: CredentialRow): Promise<void>;
  get(credentialId: string): Promise<CredentialRow | null>;
  listFor(personId: string): Promise<CredentialRow[]>;
  /** Podbija licznik tylko do przodu; zwraca czy zapis nastapil. */
  setCounter(credentialId: string, counter: number): Promise<boolean>;
}

export class InMemoryCredentialStore implements CredentialStore {
  private rows = new Map<string, CredentialRow>();
  async add(row: CredentialRow): Promise<void> {
    this.rows.set(row.credentialId, { ...row });
  }
  async get(credentialId: string): Promise<CredentialRow | null> {
    const r = this.rows.get(credentialId);
    return r ? { ...r } : null;
  }
  async listFor(personId: string): Promise<CredentialRow[]> {
    return [...this.rows.values()].filter((r) => r.personId === personId).map((r) => ({ ...r }));
  }
  async setCounter(credentialId: string, counter: number): Promise<boolean> {
    const r = this.rows.get(credentialId);
    if (!r || counter <= r.counter) return false;
    r.counter = counter;
    return true;
  }
}

export interface WebAuthnDeps {
  store: CredentialStore;
  rpId: string;
  origin: string;
  /** Zrodlo czasu dla TTL wyzwan rejestracji (domyslnie Date.now). */
  now?: () => number;
  rpName?: string;
}

const REG_CHALLENGE_TTL_MS = 5 * 60_000;

/**
 * Challenge asercji to bajty payload_hash zatwierdzanego szkicu: podpis wiaze drugi czynnik z dokladna trescia,
 * ktora czlowiek widzial (nie da sie go uzyc do innej pozycji). Wymagana weryfikacja uzytkownika (UV).
 */
export class WebAuthnVerifier implements SecondFactorVerifier {
  /** Wyzwania rejestracji: jednorazowe, z TTL, w pamieci procesu (rejestracja jest rzadka, krotkotrwala). */
  private readonly regChallenges = new Map<string, { challenge: string; exp: number }>();

  constructor(private readonly deps: WebAuthnDeps) {}

  private nowMs(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** Opcje rejestracji nowego klucza dla osoby; wymaga weryfikacji uzytkownika (UV), wyklucza juz zarejestrowane klucze. */
  async registrationOptions(personId: string): Promise<unknown> {
    const existing = await this.deps.store.listFor(personId);
    const challenge = randomBytes(32).toString('base64url');
    const opts = await generateRegistrationOptions({
      rpName: this.deps.rpName ?? 'ACOS',
      rpID: this.deps.rpId,
      userName: personId,
      userID: new TextEncoder().encode(personId),
      challenge: new TextEncoder().encode(challenge),
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({ id: c.credentialId, transports: c.transports as never })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    });
    this.regChallenges.set(personId, { challenge: opts.challenge, exp: this.nowMs() + REG_CHALLENGE_TTL_MS });
    return opts;
  }

  /** Weryfikuje odpowiedz rejestracji i zapisuje poswiadczenie. Wyzwanie jest zuzywane niezaleznie od wyniku. */
  async verifyRegistration(personId: string, response: unknown): Promise<boolean> {
    const pending = this.regChallenges.get(personId);
    this.regChallenges.delete(personId);
    if (!pending || pending.exp < this.nowMs()) return false;
    try {
      const res = await verifyRegistrationResponse({
        response: response as RegistrationResponseJSON,
        expectedChallenge: pending.challenge,
        expectedOrigin: this.deps.origin,
        expectedRPID: this.deps.rpId,
        requireUserVerification: true,
      });
      if (!res.verified) return false;
      const c = res.registrationInfo.credential;
      if (await this.deps.store.get(c.id)) return false;
      await this.deps.store.add({
        personId,
        credentialId: c.id,
        publicKey: c.publicKey,
        counter: c.counter,
        transports: (c.transports ?? []) as string[],
      });
      return true;
    } catch {
      return false;
    }
  }

  /** Wartosc challenge do wystawienia klientowi dla danego payload_hash (base64url bajtow hasha). */
  challengeFor(payloadHash: string): string {
    return Buffer.from(payloadHash, 'hex').toString('base64url');
  }

  async verify(personId: string, payloadHash: string, assertion: unknown): Promise<boolean> {
    try {
      const a = assertion as AuthenticationResponseJSON | null;
      if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !a.response) return false;
      const cred = await this.deps.store.get(a.id);
      if (!cred || cred.personId !== personId) return false;
      const res = await verifyAuthenticationResponse({
        response: a,
        expectedChallenge: this.challengeFor(payloadHash),
        expectedOrigin: this.deps.origin,
        expectedRPID: this.deps.rpId,
        requireUserVerification: true,
        credential: {
          id: cred.credentialId,
          publicKey: cred.publicKey as Uint8Array<ArrayBuffer>,
          counter: cred.counter,
          transports: cred.transports as never,
        },
      });
      if (!res.verified) return false;
      return await this.deps.store.setCounter(cred.credentialId, res.authenticationInfo.newCounter);
    } catch {
      return false;
    }
  }
}
