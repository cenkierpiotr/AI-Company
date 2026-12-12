-- M1-T13: rejestr systemow AI, ROPA (art. 30), umowy powierzenia i incydenty.
-- Numer 0016 (nadpisuje 0106 z planu): fala rownoleglych zadan dostaje 0014-0017 po 0013_llm i 0100_web_auth.
-- Rejestr to dane operacyjne zgodnosci: aplikacja blokuje technicznie (aktywacja agenta,
-- bramka PII/DPA w llm/processor-gate.ts), a podpisanie umow pozostaje procesem prawnym uzytkownika.

CREATE TABLE ai_systems (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  version      integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  purpose      text NOT NULL,
  risk_class   text NOT NULL CHECK (risk_class IN ('minimal', 'limited', 'high', 'unacceptable')),
  provider     text NOT NULL CHECK (provider IN ('codix', 'gemini', 'ollama')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, version)
);

-- Rejestr czynnosci przetwarzania (art. 30 ust. 1 RODO). Kolumny tekstowe opisuja cele i podstawy
-- prawne (nie osoby): purpose/categories/retention to opisy czynnosci, procesorzy to nazwy firm.
CREATE TABLE ropa_entries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  system_id    uuid NOT NULL REFERENCES ai_systems (id),
  purpose      text NOT NULL,
  categories   jsonb NOT NULL,
  legal_basis  text NOT NULL,
  retention    text NOT NULL,
  processors   jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ropa_entries_system_idx ON ropa_entries (system_id);

-- Podmioty przetwarzajace (dostawcy modelu i hostingu) z data umowy powierzenia.
-- Pusta dpa_signed_at = brak DPA = bramka llm blokuje prompty z PII dla tego dostawcy (M1-T01).
CREATE TABLE processors (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL UNIQUE,
  dpa_signed_at   timestamptz,
  country         text NOT NULL,
  scope           text NOT NULL CHECK (scope IN ('llm', 'hosting', 'other')),
  transfer_basis text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Incydenty (art. 33 RODO: naruszenie 72h) i terminy ustawowe liczone w strefie instancji.
CREATE TABLE incidents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('data_breach', 'unauthorized_use', 'other')),
  severity    text NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  detected_at timestamptz NOT NULL,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE statutory_deadlines (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id uuid NOT NULL REFERENCES incidents (id),
  due_at      timestamptz NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('notify_uodo', 'notify_subjects', 'internal_review')),
  tz          text NOT NULL DEFAULT 'Europe/Warsaw',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX statutory_deadlines_incident_idx ON statutory_deadlines (incident_id);

-- Kazdy aktywny agent musi wskazywac pozycje rejestru: bez wpisu nie mozna aktywowac.
ALTER TABLE agents
  ADD COLUMN ai_system_id uuid REFERENCES ai_systems (id);

-- Aktywacja wymaga powiazania z rejestrem: status active tylko z ai_system_id.
-- (Semantyka: aplikacja sprawdza przez agentActivationCheck; constraint pilnuje na poziomie bazy.)
CREATE FUNCTION agents_active_require_register() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'active' AND NEW.ai_system_id IS NULL THEN
    RAISE EXCEPTION 'agent_active_without_register: agent % nie wskazuje pozycji rejestru ai_systems', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER agents_active_require_register_trg
  BEFORE INSERT OR UPDATE OF status, ai_system_id ON agents
  FOR EACH ROW EXECUTE FUNCTION agents_active_require_register();

-- Rejestr edytowany wylacznie przez API (rola admin); app_rw dostaje tylko odczyt.
-- DEFAULT PRIVILEGES z 0000_init.sql nadalby pelne DML, wiec odbieramy je jawnie:
-- zapisy w przyszlosci przejmie rola serwisowa, po stronie API piluje guard admina.
REVOKE INSERT, UPDATE, DELETE ON ai_systems, ropa_entries, processors, incidents, statutory_deadlines FROM app_rw;
GRANT SELECT ON ai_systems, ropa_entries, processors, incidents, statutory_deadlines TO app_rw;
