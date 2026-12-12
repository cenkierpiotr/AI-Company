-- M1-T15: kanał zgłoszeń nieprawidłowości (whistleblowing) i rekordy szkoleń AI literacy (art. 4 AI Act).
-- Zgłoszenie jest anonimowe: żadnej kolumny z IP, user-agentem, identyfikatorem sesji czy zgłaszającego.
-- Treść leży wyłącznie jako szyfrogram (ciphertext bytea), klucz instancji (KEK) w SecretStore.

CREATE TABLE whistle_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Losowy numer sprawy do weryfikacji statusu przez zgłaszającego (bez logowania).
  case_number text NOT NULL UNIQUE,
  received_at timestamptz NOT NULL DEFAULT now(),
  -- Koperta AES-GCM: wersja(1) | nonce(12) | ciphertext | tag(16); treść nigdy jawnie.
  ciphertext  bytea NOT NULL,
  -- Referencja do rekordu pii_vault z tą samą treścią (kanał odczytu przez rolę wskazaną w ustawieniach).
  vault_ref   uuid NOT NULL,
  -- Odczyt tylko przez rolę wskazaną w instance_settings.whistle_access_role.
  status      text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'acknowledged', 'closed')),
  -- Termin potwierdzenia przyjęcia (received_at + whistle_ack_days dni kalendarzowych);
  -- po acknowledged NULL. Zwykły timer ustawowy, bo tabela timers (M0-T13) nie jest jeszcze w tej gałęzi.
  ack_due_at  timestamptz
);

CREATE INDEX whistle_reports_received_idx ON whistle_reports (received_at DESC);

-- Rekordy ukończenia modułów szkoleń AI literacy (art. 4 AI Act, poziom zgodności z wiedzą).
CREATE TABLE ai_literacy_records (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id   uuid NOT NULL REFERENCES people (id),
  -- Stała lista modułów (słownik w aplikacji); nowy modul to zmiana tej CHECK i kontraktu.
  module      text NOT NULL CHECK (module IN ('ai-act-basics', 'ai-risk-classes', 'ai-tools-practice')),
  completed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (person_id, module)
);

GRANT SELECT, INSERT, UPDATE ON whistle_reports, ai_literacy_records TO app_rw;

-- Rola, której konta mogą czytać zgłoszenia (domyślnie compliance; zmienia admin w ustawieniach).
-- Ograniczenie wartości: tylko rola nadzwyczajna (compliance albo admin), nigdy viewer/approver,
-- bo odczyt zgłoszeń to uprawnienie nadzwyczajne przyznawane świadomie.
INSERT INTO instance_settings (key, value) VALUES
  ('whistle_access_role', '"compliance"'::jsonb),
  -- Termin potwierdzenia przyjęcia zgłoszenia w dniach kalendarzowych (timer statutory).
  ('whistle_ack_days', '7'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Rola compliance: konta, którym admin powierza odbiór zgłoszeń (art. 20 dyrektywy 2025/2670).
-- Rozszerzenie CHECK z 0002_org o compliance; istniejące wiersze są bez zmian.
ALTER TABLE user_accounts
  DROP CONSTRAINT IF EXISTS user_accounts_role_check,
  ADD CONSTRAINT user_accounts_role_check
  CHECK (role IN ('admin', 'approver', 'viewer', 'compliance'));

-- CHECK'i na ustawienia kanału: rola z listy, dni 1-30.
ALTER TABLE instance_settings
  ADD CONSTRAINT whistle_access_role_allowed
  CHECK (key <> 'whistle_access_role' OR (jsonb_typeof(value) = 'string'
    AND (value #>> '{}') IN ('compliance', 'admin'))),
  ADD CONSTRAINT whistle_ack_days_range
  CHECK (key <> 'whistle_ack_days' OR (jsonb_typeof(value) = 'number'
    AND (value #>> '{}')::int BETWEEN 1 AND 30));
