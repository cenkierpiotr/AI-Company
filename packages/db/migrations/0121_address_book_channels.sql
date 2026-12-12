-- OIC-T04/T08: kanaly kontaktu, profil osobowosciowy i styl komunikacji w ksiazce adresowej (ADR-0013).
-- Tylko kody kanalow (wartosci adresowe nadal w pii_vault: email_ref, phone_ref). Profil i styl dotycza wylacznie agentow,
-- bez danych osoby fizycznej (CHECK kind = 'agent').

ALTER TABLE address_book_contacts
  ADD COLUMN channels text[] NOT NULL DEFAULT '{}'
    CHECK (channels <@ ARRAY['email', 'sms', 'phone', 'chat']::text[]),
  ADD COLUMN preferred_channel text
    CHECK (preferred_channel IS NULL OR preferred_channel IN ('email', 'sms', 'phone', 'chat')),
  ADD COLUMN personality_profile text
    CHECK (personality_profile IS NULL OR length(personality_profile) BETWEEN 1 AND 1000),
  ADD COLUMN communication_style text
    CHECK (communication_style IS NULL OR length(communication_style) BETWEEN 1 AND 1000),
  ADD CONSTRAINT address_book_preferred_in_channels CHECK (preferred_channel IS NULL OR preferred_channel = ANY (channels)),
  ADD CONSTRAINT address_book_profile_agent_only CHECK (kind = 'agent' OR (personality_profile IS NULL AND communication_style IS NULL));
