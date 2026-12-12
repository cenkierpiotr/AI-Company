import { z } from 'zod';
import { TaintLevelSchema } from './taint.js';

// M1-T06: manifest skilla (paczka semver z testami, review S5).
// Manifest deklaruje sufit autonomii z testów; efektywny poziom liczy policy-engine
// jako min(max_autonomy, polityka instancji, polityka agenta) - patrz ADR-0007 i review W6:
// manifest NIE deklaruje efektywnego poziomu ani kanałów eskalacji (Slack/Telegram to adaptery od M2).

export const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

export const SkillRiskClassSchema = z.enum(['low', 'medium', 'high', 'critical']);
export type SkillRiskClass = z.infer<typeof SkillRiskClassSchema>;

export const SkillStatusSchema = z.enum(['draft', 'active', 'retired']);
export type SkillStatus = z.infer<typeof SkillStatusSchema>;

// Wersja paczki semver: X.Y.Z (bez prerelease w M1).
export const SemverSchema = z.string().regex(SEMVER_RE, 'wersja musi być w formacie X.Y.Z');
export type Semver = z.infer<typeof SemverSchema>;

/** Zestawienie wersji semver na trójkę liczb; porównanie po wszystkich składowych. */
export function parseSemver(v: string): [number, number, number] {
  const m = SEMVER_RE.exec(v);
  if (!m) throw new Error(`Niepoprawna wersja: ${v}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareSemver(a: string, b: string): number {
  const [am, ap, ap2] = parseSemver(a);
  const [bm, bp, bp2] = parseSemver(b);
  return am - bm || ap - bp || ap2 - bp2;
}

export function isMajorBump(prev: string, next: string): boolean {
  return parseSemver(next)[0] > parseSemver(prev)[0];
}

// Adres czatu w dowolnym polu tekstowym manifestu: eskalacje idą do inboxu, nie do zewnętrznych czatów (review W6).
// Dopasowuje domeny czatów (finanse.slack.com, teams.microsoft.com, t.me, discord.gg) i nazwy kanałów (#kanal).
const CHAT_ADDRESS_RE =
  /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:slack|discord)\.(?:com|gg|me)\/?\S*|(?:https?:\/\/)?(?:[a-z0-9-]+\.)*teams\.(?:microsoft\.)?com\/?\S*|(?:https?:\/\/)?(?:[a-z0-9-]+\.)*telegram\.(?:me|com)\/?\S*|(?:https?:\/\/)?\bt\.me\/\S*|(?:^|\s)#[a-z0-9][a-z0-9_-]{1,30}\b/i;

const noChat = (field: string) =>
  z.string().refine((s) => !CHAT_ADDRESS_RE.test(s), {
    message: `Pole ${field} manifestu skilla zawiera adres czatu (Slack/Telegram/Discord/Teams); eskalacje kieruje inbox, patrz review W6.`,
  });

// Pola zakazane w manifeście (review W6): zakodowany poziom autonomii i kanały eskalacji.
// Schemat jest strict, więc nieznane klucze odrzuca Zod; ta lista trafia do komunikatu testowego i dokumentacji.
export const FORBIDDEN_MANIFEST_KEYS: readonly string[] = [
  'autonomy_level',
  'escalation',
  'escalations',
  'slack',
  'slack_channel',
  'webhook_url',
  'notify_channel',
];

const nameSchema = z
  .string()
  .min(2)
  .max(100)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'nazwa skilla: małe litery, cyfry i myślniki')
  .pipe(noChat('name'));

const textSchema = (field: string) => z.string().min(1).max(2000).pipe(noChat(field));

export const SkillManifestSchema = z.strictObject({
  api_version: z.literal('v1alpha1'),
  name: nameSchema,
  version: SemverSchema,
  // Sufit autonomii z testów skilla (L1-L4); brak pola = odrzucenie (domyślnie 1 dopiero przy instalacji w rejestrze).
  max_autonomy: z.number().int().min(1).max(4),
  role: textSchema('role'),
  description: textSchema('description').optional(),
  // Taint, który skilla może przetwarzać; treści untrusted wymagają kwarantanny (M1-T02).
  max_taint: TaintLevelSchema,
  risk_class: SkillRiskClassSchema,
  // Podstawa prawna przetwarzania (ROPA art. 6), np. "art. 6 ust. 1 lit. b RODO".
  legal_basis: textSchema('legal_basis'),
  // Osoba odpowiedzialna za treść i aktualizację skilla.
  owner: textSchema('owner'),
  // M2-T10: karta stanowiskowa agenta. Brak pola = brak dostępu (fail closed, Tool Pruning).
  tools: z.array(z.string().min(1).max(100)).max(50).optional(),
  mcp_resources: z.array(z.string().min(1).max(200)).max(50).optional(),
  mcp_prompts: z.array(z.string().min(1).max(100)).max(50).optional(),
});

export type SkillManifest = z.infer<typeof SkillManifestSchema>;

/** Parsowanie manifestu skilla z nieznanych danych; fail closed na każdej niezgodności. */
export function parseSkillManifest(raw: unknown): SkillManifest {
  return SkillManifestSchema.parse(raw);
}
