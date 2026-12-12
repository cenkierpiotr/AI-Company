-- M2-T11: Brand Kit, papeteria, stopki i szablony pism. Numer 0031 przydzielony zadaniu (plan: 0210).
-- Brak PII: dane firmy (nie osoby), szablony z placeholderami; imie i stanowisko osoby podstawiane w czasie renderu.

CREATE TABLE brand_kits (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version       integer NOT NULL CHECK (version >= 1),
  company_name  text NOT NULL CHECK (length(company_name) BETWEEN 1 AND 200),
  company_line  text NOT NULL CHECK (length(company_line) BETWEEN 1 AND 500),
  contact_email text NOT NULL CHECK (length(contact_email) BETWEEN 3 AND 200),
  primary_color text NOT NULL DEFAULT '#2c3e50' CHECK (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  logo_url      text CHECK (logo_url IS NULL OR logo_url ~ '^https://'),
  logo_bytes    integer CHECK (logo_bytes IS NULL OR logo_bytes BETWEEN 1 AND 524288),
  updated_by    uuid NOT NULL REFERENCES people (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (version)
);

-- Wersjonowane szablony; kazda zmiana to nowy wiersz pending, aktywna jest najwyzsza zatwierdzona wersja.
CREATE TABLE letterhead_templates (
  id           uuid NOT NULL DEFAULT gen_random_uuid(),
  kind         text NOT NULL CHECK (kind IN ('letterhead', 'footer', 'signature')),
  version      integer NOT NULL CHECK (version >= 1),
  html         text NOT NULL CHECK (length(html) BETWEEN 1 AND 100000),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by uuid NOT NULL REFERENCES people (id),
  approved_by  uuid REFERENCES people (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz,
  PRIMARY KEY (id, version),
  -- Cztery oczy: zatwierdzajacy rozny od autora; decyzja kompletna.
  CONSTRAINT template_four_eyes CHECK (approved_by IS NULL OR approved_by <> requested_by),
  CONSTRAINT template_decision_complete CHECK (
    (status = 'pending' AND approved_by IS NULL AND decided_at IS NULL)
    OR (status <> 'pending' AND approved_by IS NOT NULL AND decided_at IS NOT NULL)
  ),
  -- Stopka AI nieusuwalna: papeteria i stopka musza zawierac znacznik {{ai_footer}}.
  CONSTRAINT template_ai_footer_required CHECK (kind = 'signature' OR html LIKE '%{{ai_footer}}%')
);
CREATE INDEX letterhead_templates_kind_idx ON letterhead_templates (kind, status, version DESC);

CREATE TABLE signatures (
  person_id  uuid PRIMARY KEY REFERENCES people (id),
  html       text NOT NULL CHECK (length(html) BETWEEN 1 AND 20000),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON brand_kits TO app_rw;
GRANT SELECT, INSERT, UPDATE ON letterhead_templates TO app_rw;
GRANT SELECT, INSERT, UPDATE ON signatures TO app_rw;
