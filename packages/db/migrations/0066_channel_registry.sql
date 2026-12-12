-- OIC-T08: rejestr kanalow i dziennik wysylek (ChannelAdapter, draft domyslnie, execute po zatwierdzeniu).
-- Numeracja 0066 wg zlecenia (T05-T07 maja 0064-0065 i dalej, luki dozwolone przez allowGaps).
-- Tryb draft/execute kanalu zyje w connector_settings (0040, connector = code kanalu, direction out);
-- kill-switch kanalu to wpis kill_switches ze scope 'connector' i target_id = code kanalu.
-- Tresc wiadomosci NIE jest tu trzymana: draft_ref wskazuje wiersz pii_vault (zaszyfrowany).
-- Kody powodow to kody techniczne, nie wolny tekst.

CREATE TABLE channels (
  code          text PRIMARY KEY CHECK (code ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  kind          text NOT NULL CHECK (kind IN ('email', 'sms', 'chat', 'voice', 'webhook', 'social', 'other')),
  active        boolean NOT NULL DEFAULT true,
  registered_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE channel_dispatches (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel           text NOT NULL REFERENCES channels (code),
  agent_id          uuid NOT NULL REFERENCES agent_worker_profiles (agent_id),
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'blocked', 'failed', 'cancelled')),
  execute_requested boolean NOT NULL DEFAULT false,
  reason_code       text CHECK (reason_code ~ '^[a-z0-9_]{1,64}$'),
  external_ref      text CHECK (external_ref ~ '^[A-Za-z0-9._:-]{1,128}$'),
  draft_ref         uuid REFERENCES pii_vault (id),
  approval_id       uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  -- wysylka tylko po jawnym zadaniu execute i z zatwierdzeniem
  CHECK (status <> 'sent' OR (execute_requested AND approval_id IS NOT NULL)),
  -- blokada zawsze ma kod powodu
  CHECK (status <> 'blocked' OR reason_code IS NOT NULL)
);
CREATE INDEX channel_dispatches_channel_status_idx ON channel_dispatches (channel, status);
CREATE INDEX channel_dispatches_agent_idx ON channel_dispatches (agent_id, created_at);

GRANT SELECT, INSERT, UPDATE ON channels TO app_rw;
GRANT SELECT, INSERT, UPDATE ON channel_dispatches TO app_rw;
