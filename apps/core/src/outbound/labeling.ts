import type { Queryable } from '../safety/counter-store.js';
import {
  AI_FOOTER_TEXT,
  AI_GENERATED_HEADER,
  AI_GENERATED_VALUE,
  AI_SENDER_SUFFIX,
} from '../templates/ai-label.js';
import { renderBrandedBody, type BrandContextProvider } from '../brand/provider.js';

// Klucz ustawienia instancji (instance_settings.ai_sender_label, domyślnie true).
export const AI_SENDER_LABEL_KEY = 'ai_sender_label';

// Odczyt ustawienia ai_sender_label (art. 50 AI Act). Steruje WYŁĄCZNIE sufiksem
// nadawcy; stopka i metadane X-AI-Generated są zawsze obecne, niezależnie od tej wartości.
export interface AiLabelSettings {
  senderLabelEnabled(): Promise<boolean>;
}
export interface AiLabelSettingsWriter {
  writeSenderLabel(enabled: boolean): Promise<void>;
}

export class InMemoryAiLabelSettings implements AiLabelSettings, AiLabelSettingsWriter {
  enabled: boolean;
  constructor(enabled = true) {
    this.enabled = enabled;
  }
  async senderLabelEnabled(): Promise<boolean> {
    return this.enabled;
  }
  async writeSenderLabel(enabled: boolean): Promise<void> {
    this.enabled = enabled;
  }
}

export class PgAiLabelSettings implements AiLabelSettings, AiLabelSettingsWriter {
  constructor(private readonly db: Queryable) {}
  async senderLabelEnabled(): Promise<boolean> {
    const res = await this.db.query(`SELECT value FROM instance_settings WHERE key = $1`, [AI_SENDER_LABEL_KEY]);
    const row = res.rows[0];
    // Brak wiersza = domyślna wartość z migracji 0001 (true); fail closed na wypadek śmieci.
    return row ? row['value'] === true : true;
  }
  async writeSenderLabel(enabled: boolean): Promise<void> {
    await this.db.query(
      `UPDATE instance_settings SET value = $2::jsonb, updated_at = now() WHERE key = $1`,
      [AI_SENDER_LABEL_KEY, JSON.stringify(enabled)],
    );
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// Renderuje treść wychodzącą ze szkicu: dopisuje etykietę "(AI)" do nazwy nadawcy
// (gdy włączona), stopkę AI do treści oraz nagłówek metadanych X-AI-Generated: true.
// Stopka i metadane są niewyłączalne; jedyna decyzja konfigurowalna to sufiks nadawcy.
// M2-T11 (Brand Kit) rozszerzy stopkę przez renderAiFooter(extension), nie zastąpi jej.
export function applyAiLabeling(payload: unknown, opts: { senderLabel: boolean }): Record<string, unknown> {
  const base = isRecord(payload) ? { ...payload } : {};
  if (opts.senderLabel && typeof base['sender_name'] === 'string') {
    const name = base['sender_name'];
    if (!name.endsWith(AI_SENDER_SUFFIX)) base['sender_name'] = `${name}${AI_SENDER_SUFFIX}`;
  }
  if (typeof base['body'] === 'string' && !base['body'].includes(AI_FOOTER_TEXT)) {
    base['body'] = `${base['body']}${AI_FOOTER_TEXT}`;
  }
  base[AI_GENERATED_HEADER] = AI_GENERATED_VALUE;
  return base;
}

// M2-T11: papeteria Brand Kitu. Dokłada body_html (letterhead + sygnatura + {{ai_footer}} z renderTemplate)
// obok body tekstowego; tekstowa stopka AI w body zostaje, więc oznaczenie nie zależy od szablonu.
// Brak kitu lub body = payload bez zmian. Sygnatura bierze sender_name (bez sufiksu AI) i opcjonalne sender_role.
export async function applyBrandTemplates(
  payload: Record<string, unknown>,
  brand: BrandContextProvider | undefined,
): Promise<Record<string, unknown>> {
  if (!brand || typeof payload['body'] !== 'string') return payload;
  const ctx = await brand.context();
  if (!ctx) return payload;
  const name = typeof payload['sender_name'] === 'string' ? payload['sender_name'] : undefined;
  const role = typeof payload['sender_role'] === 'string' ? payload['sender_role'] : undefined;
  const text = payload['body'].replace(AI_FOOTER_TEXT, '');
  return {
    ...payload,
    body_html: renderBrandedBody(ctx, {
      body: text,
      ...(name !== undefined ? { senderName: name } : {}),
      ...(role !== undefined ? { senderRole: role } : {}),
    }),
  };
}
