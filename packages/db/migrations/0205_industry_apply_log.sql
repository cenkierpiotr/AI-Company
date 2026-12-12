-- W48 Industry: dziennik zastosowan pakietu branzowego (append-only). Tryb draft (ADR-0023): wpis powstaje takze bez zmian w dzialach.

CREATE TABLE industry_apply_log (
  id                uuid PRIMARY KEY,
  industry          text NOT NULL CHECK (industry IN ('services_it', 'commerce', 'manufacturing', 'construction', 'healthcare', 'finance', 'education', 'ngo')),
  mode              text NOT NULL CHECK (mode IN ('draft', 'live')),
  departments_added integer NOT NULL CHECK (departments_added >= 0),
  applied_at        timestamptz NOT NULL,
  applied_by        uuid NOT NULL
);

CREATE INDEX industry_apply_log_applied_at_idx ON industry_apply_log (applied_at);

GRANT SELECT, INSERT ON industry_apply_log TO app_rw;
