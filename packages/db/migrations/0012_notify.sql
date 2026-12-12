-- 0012_notify: godziny pracy i kolejka powiadomien (M1-T14, art. 132 KP, prawo do odlaczenia)
-- Kolejka trzyma tylko referencje (kind, channel, ref), nigdy tresci powiadomienia (PII).
CREATE TABLE notification_prefs (
  person_id  uuid PRIMARY KEY REFERENCES people (id),
  work_hours jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notification_queue (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id   uuid NOT NULL REFERENCES people (id),
  kind        text NOT NULL,
  channel     text NOT NULL,
  ref         text NOT NULL,
  release_at  timestamptz NOT NULL,
  released_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Kolejka zwalniania: tylko niezwolnione wpisy, w kolejnosci terminu i dodania.
CREATE INDEX notification_queue_due_idx ON notification_queue (release_at, created_at)
  WHERE released_at IS NULL;
