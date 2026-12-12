-- W51 Task 6: raport z audytu. Szkic tworzy agent lub czlowiek; wersja koncowa tylko czlowiek (final_by). Jeden raport na audyt.

CREATE TABLE ia_reports (
  audit_id   uuid PRIMARY KEY REFERENCES ia_audits (id),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'final')),
  drafted_by uuid NOT NULL,
  final_by   uuid,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CHECK ((status = 'final') = (final_by IS NOT NULL))
);

GRANT SELECT, INSERT ON ia_reports TO app_rw;
GRANT UPDATE (body, status, final_by, updated_at) ON ia_reports TO app_rw;
