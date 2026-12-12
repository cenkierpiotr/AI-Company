import { createError, type ActionableError } from '@acos/contracts';
import type postgres from 'postgres';
import { checkStyleUniqueness, DEFAULT_STYLE_SIMILARITY_THRESHOLD, StyleProfileSchema, type StyleProfile } from '../identity/style.js';
import { ensureSubject } from './subject-registry.js';
import type { PiiVaultRepo } from './pii-vault.js';

export interface CreateIdentityInput {
  agentId: string;
  firstName: string;
  lastName: string;
  email: string;
  contacts?: string;
}

export interface NewProfileVersion {
  jobTitle: string;
  style: StyleProfile;
  createdBy?: string;
  similarityThreshold?: number;
}

function validation(field: string, message: string, correlationId: string): ActionableError {
  return createError({
    code: 'VALIDATION_FAILED',
    message,
    correlation_id: correlationId,
    field_errors: [{ field, message }],
  });
}

// Rejestr tozsamosci agentow (OIC-T01) i wersji profilu ze stylem (OIC-T02).
// Imie, nazwisko, mail i kontakty trafiaja tylko do pii_vault (zaszyfrowane), w tabeli zostaja referencje.
export class AgentIdentityRepo {
  constructor(
    private readonly sql: postgres.Sql,
    private readonly vault: PiiVaultRepo,
  ) {}

  async create(input: CreateIdentityInput): Promise<{ id: string; subjectId: string }> {
    const subjectId = await ensureSubject(this.sql, 'agent_identity', input.agentId);
    const first = await this.vault.write(subjectId, 'first_name', input.firstName);
    const last = await this.vault.write(subjectId, 'last_name', input.lastName);
    const mail = await this.vault.write(subjectId, 'email', input.email);
    const contacts = input.contacts ? await this.vault.write(subjectId, 'contacts', input.contacts) : null;
    const [r] = await this.sql<{ id: string }[]>`
      INSERT INTO agent_identities (agent_id, subject_id, first_name_ref, last_name_ref, email_ref, contacts_ref)
      VALUES (${input.agentId}, ${subjectId}, ${first.id}, ${last.id}, ${mail.id}, ${contacts?.id ?? null})
      RETURNING id`;
    return { id: r!.id, subjectId };
  }

  // Dodaje nowa wersje profilu i czyni ja aktywna. Odrzuca styl zbyt podobny do stylu innego agenta.
  async addProfileVersion(identityId: string, p: NewProfileVersion, correlationId = 'identity'): Promise<{ id: string; version: number }> {
    const parsed = StyleProfileSchema.safeParse(p.style);
    if (!parsed.success) {
      throw validation('style', `Niepoprawny profil stylu: ${parsed.errors.join(', ')}.`, correlationId);
    }
    const style = parsed.data;
    const threshold = p.similarityThreshold ?? DEFAULT_STYLE_SIMILARITY_THRESHOLD;
    return this.sql.begin(async (tx) => {
      // Blokada wiersza tozsamosci serializuje rownolegle wersje tego samego agenta.
      const locked = await tx`SELECT id FROM agent_identities WHERE id = ${identityId} FOR UPDATE`;
      if (locked.length === 0) throw validation('identityId', 'Nieznana tozsamosc agenta.', correlationId);
      const others = await tx<{ identity_id: string; role_code: string; tone: string; traits: string[]; phrases: string[]; formality: string; avg_sentence_words: number }[]>`
        SELECT v.identity_id, s.role_code, s.tone, s.traits, s.phrases, s.formality, s.avg_sentence_words
        FROM agent_profile_versions v JOIN agent_profile_style s ON s.version_id = v.id
        WHERE v.is_active AND v.identity_id <> ${identityId}`;
      const clashes = checkStyleUniqueness(
        style,
        others.map((o) => ({
          identityId: o.identity_id,
          style: {
            roleCode: o.role_code,
            tone: o.tone as StyleProfile['tone'],
            traits: o.traits,
            phrases: o.phrases,
            formality: Number(o.formality),
            avgSentenceWords: o.avg_sentence_words,
          },
        })),
        threshold,
      );
      if (clashes.length > 0) {
        throw validation('style', `Styl zbyt podobny do innego agenta (podobienstwo ${clashes[0]!.similarity.toFixed(2)} > ${threshold}).`, correlationId);
      }
      const [nr] = await tx<{ next: number }[]>`
        SELECT COALESCE(MAX(version), 0) + 1 AS next FROM agent_profile_versions WHERE identity_id = ${identityId}`;
      const next = nr!.next;
      await tx`UPDATE agent_profile_versions SET is_active = false WHERE identity_id = ${identityId} AND is_active`;
      const [v] = await tx<{ id: string }[]>`
        INSERT INTO agent_profile_versions (identity_id, version, is_active, job_title, created_by)
        VALUES (${identityId}, ${next}, true, ${p.jobTitle}, ${p.createdBy ?? null}) RETURNING id`;
      await tx`
        INSERT INTO agent_profile_style (version_id, role_code, tone, traits, phrases, formality, avg_sentence_words)
        VALUES (${v!.id}, ${style.roleCode}, ${style.tone}, ${tx.json(style.traits)}, ${tx.json(style.phrases)},
                ${style.formality}, ${style.avgSentenceWords})`;
      return { id: v!.id, version: next };
    }) as Promise<{ id: string; version: number }>;
  }
}
