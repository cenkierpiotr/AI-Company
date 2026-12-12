-- W51 Task 6: ocena ryzyka zawodowego (prawdopodobienstwo x nasilenie, skala 1-5). Poziom wylicza kod.
-- Zatwierdzenie (approved_by) tylko czlowiek; zatwierdzona ocena jest niezmienna. Jedna ocena na (stanowisko, zagrozenie).

CREATE TABLE bhp_risk_assessments (
  id          uuid PRIMARY KEY,
  workplace   text NOT NULL CHECK (length(workplace) BETWEEN 1 AND 200),
  hazard      text NOT NULL CHECK (length(hazard) BETWEEN 1 AND 200),
  probability integer NOT NULL CHECK (probability BETWEEN 1 AND 5),
  severity    integer NOT NULL CHECK (severity BETWEEN 1 AND 5),
  score       integer NOT NULL CHECK (score = probability * severity),
  level       text NOT NULL CHECK (level IN ('low', 'medium', 'high')),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'proposed', 'approved')),
  approved_by uuid,
  approved_at timestamptz,
  created_at  timestamptz NOT NULL,
  CHECK ((status = 'approved') = (approved_by IS NOT NULL)),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  UNIQUE (workplace, hazard)
);

GRANT SELECT, INSERT ON bhp_risk_assessments TO app_rw;
GRANT UPDATE (probability, severity, score, level, status, approved_by, approved_at) ON bhp_risk_assessments TO app_rw;
