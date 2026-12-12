-- M4-T03: limity wysylki e-mail (dzienny, na domene, na kontakt) i rozgrzewanie skrzynki.
-- Wartosci trzyma instance_settings.email (zgodnie z planem M4); liczniki ida do istniejacej
-- tabeli rate_counters, wiec nowych kolumn tekstowych nie przybywa.
-- Rozgrzewanie: limit dnia = min(daily, start + dzien * step, max).

INSERT INTO instance_settings (key, value) VALUES (
  'email',
  '{"daily": 200, "per_domain": 40, "per_contact": 2, "warmup": {"start": 20, "step": 10, "max": 200}}'::jsonb
) ON CONFLICT (key) DO NOTHING;

-- Ksztalt sprawdzany w bazie (fail closed): zle dane nie wejda, walidacja w kodzie nie jest jedyna.
ALTER TABLE instance_settings
  ADD CONSTRAINT email_limits_shape CHECK (
    key <> 'email' OR (
      jsonb_typeof(value) = 'object'
      AND CASE WHEN jsonb_typeof(value -> 'daily') = 'number'
               THEN (value ->> 'daily')::int BETWEEN 1 AND 5000 ELSE false END
      AND CASE WHEN jsonb_typeof(value -> 'per_domain') = 'number'
               THEN (value ->> 'per_domain')::int BETWEEN 1 AND 5000 ELSE false END
      AND CASE WHEN jsonb_typeof(value -> 'per_contact') = 'number'
               THEN (value ->> 'per_contact')::int BETWEEN 1 AND 100 ELSE false END
      AND CASE WHEN jsonb_typeof(value -> 'warmup') = 'object'
               THEN CASE WHEN jsonb_typeof(value -> 'warmup' -> 'start') = 'number'
                         THEN (value -> 'warmup' ->> 'start')::int BETWEEN 0 AND 5000 ELSE false END
                    AND CASE WHEN jsonb_typeof(value -> 'warmup' -> 'step') = 'number'
                         THEN (value -> 'warmup' ->> 'step')::int BETWEEN 0 AND 5000 ELSE false END
                    AND CASE WHEN jsonb_typeof(value -> 'warmup' -> 'max') = 'number'
                         THEN (value -> 'warmup' ->> 'max')::int BETWEEN 1 AND 5000 ELSE false END
               ELSE false END
    )
  );
