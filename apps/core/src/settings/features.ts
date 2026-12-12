import { z } from 'zod';

// Rejestr znanych przelacznikow opcjonalnych integracji. Domyslnie WSZYSTKIE wylaczone (brak wiersza = OFF).
// Nowy klucz = dopisanie tutaj (nieznany klucz w API to 400). Konfiguracja walidowana schematem zod danego klucza.

export const FEATURE_KEYS = ['auto_accreditation', 'alert_email', 'offsite_backup', 'approval_policies'] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export interface FeatureSpec {
  key: FeatureKey;
  title: string;
  description: string;
  /** Pola konfiguracji (do formularza w panelu). */
  fields: Array<{ name: string; label: string; required: boolean; placeholder?: string }>;
  /** Schemat pelnej konfiguracji (wymagany przy wlaczeniu). */
  schema: z.ZodObject<z.ZodRawShape>;
}

// Bez cudzyslowow, spacji i znakow specjalnych: wartosci trafiaja do plikow konfiguracyjnych (alertmanager) przez skrypt ops.
const emailSchema = z.string().max(254).regex(/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/, 'niepoprawny adres e-mail');
const smtpHostSchema = z.string().max(253).regex(/^[A-Za-z0-9.-]+(:[0-9]{1,5})?$/, 'oczekiwano host albo host:port');
const rcloneRemoteSchema = z.string().max(200).regex(/^[A-Za-z0-9_.-]+:[A-Za-z0-9_./-]*$/, 'oczekiwano remote:sciezka');

export const FEATURE_REGISTRY: Readonly<Record<FeatureKey, FeatureSpec>> = {
  auto_accreditation: {
    key: 'auto_accreditation',
    title: 'Auto-akredytacja agentów',
    description:
      'Po aktywacji agenta system sam nadaje akredytacje na aktywne skille z jego manifestu (agent klasy critical nigdy). Wyłączone: akredytacje nadaje człowiek ręcznie. Zmienna ACOS_AUTO_ACCREDIT=0 wymusza wyłączenie niezależnie od tego przełącznika.',
    fields: [],
    schema: z.strictObject({}),
  },
  alert_email: {
    key: 'alert_email',
    title: 'Alerty e-mail (Alertmanager)',
    description:
      'Wysyłka alertów Prometheusa na adres e-mail. Wyłączone: Alertmanager dostaje konfigurację bez odbiorcy (alerty widoczne tylko w UI). Wymaga hasła SMTP (ACOS_ALERT_SMTP_PASS_FILE). Konfigurację renderuje infra/ops/render-alertmanager.sh.',
    fields: [
      { name: 'address', label: 'Adres odbiorcy i nadawcy', required: true, placeholder: 'alerty@firma.pl' },
      { name: 'smtp_host', label: 'Serwer SMTP (host:port)', required: true, placeholder: 'smtp.gmail.com:587' },
    ],
    schema: z.strictObject({ address: emailSchema, smtp_host: smtpHostSchema }),
  },
  offsite_backup: {
    key: 'offsite_backup',
    title: 'Kopie off-site (rclone)',
    description:
      'Wysyłka zaszyfrowanych (age) kopii zapasowych do zdalnego magazynu rclone. Wymaga zdefiniowanego remote i poświadczeń poza repozytorium (backup.env). Przełącznik informuje operatora i skrypty ops (infra/ops/feature-setting.sh offsite_backup).',
    fields: [{ name: 'remote', label: 'Remote rclone (nazwa:ścieżka)', required: true, placeholder: 's3acos:bucket/acos' }],
    schema: z.strictObject({ remote: rcloneRemoteSchema }),
  },
  approval_policies: {
    key: 'approval_policies',
    title: 'Polityki akceptacji (egzekwowanie)',
    description:
      'Włączone: silnik stosuje polityki akceptacji (tryby auto, auto z powiadomieniem, wymaga akceptacji; macierz w zakładce Akceptacje). Wyłączone: wyłącznik awaryjny, każda akcja agenta wraca do trybu szkicu i czeka na człowieka (jak preset Ostrożny). Twarde bezpieczniki (kill switch, e-podpis, kwarantanna, audyt, limity) działają zawsze.',
    fields: [],
    schema: z.strictObject({}),
  },
};

export function isFeatureKey(k: string): k is FeatureKey {
  return (FEATURE_KEYS as readonly string[]).includes(k);
}

export interface ParsedFeatureInput {
  enabled: boolean;
  config: Record<string, unknown>;
}

export type ParseResult = { ok: true; value: ParsedFeatureInput } | { ok: false; errors: Array<{ field: string; message: string }> };

const BodySchema = z.strictObject({ enabled: z.boolean(), config: z.record(z.string(), z.unknown()).optional() });

/** Walidacja ciala PUT: przy wlaczeniu pelny schemat konfiguracji, przy wylaczeniu schemat czesciowy (konfiguracje mozna zachowac). */
export function parseFeatureInput(key: FeatureKey, body: unknown): ParseResult {
  const b = BodySchema.safeParse(body);
  if (!b.success) return { ok: false, errors: b.error.issues.map((i) => ({ field: i.path.join('.') || 'body', message: i.message })) };
  const schema = b.data.enabled ? FEATURE_REGISTRY[key].schema : FEATURE_REGISTRY[key].schema.partial();
  const c = schema.safeParse(b.data.config ?? {});
  if (!c.success) return { ok: false, errors: c.error.issues.map((i) => ({ field: ['config', ...i.path].join('.'), message: i.message })) };
  return { ok: true, value: { enabled: b.data.enabled, config: c.data as Record<string, unknown> } };
}
