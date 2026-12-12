-- W53 Task 53: analityka/BI. Rejestr definicji metryk (idempotentny po kodzie) i wartosci punktowe w okresach.
-- Dane firmowe/syntetyczne (bez danych osobowych). Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE bi_metrics (
  id          uuid PRIMARY KEY,
  code        text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{1,63}$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  unit        text NOT NULL DEFAULT '' CHECK (length(unit) <= 20),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  created_at  timestamptz NOT NULL,
  UNIQUE (code)
);

CREATE TABLE bi_metric_values (
  id          uuid PRIMARY KEY,
  metric_code text NOT NULL REFERENCES bi_metrics (code),
  period      text NOT NULL CHECK (period ~ '^\d{4}(-(Q[1-4]|H[12]|(0[1-9]|1[0-2])))?$'),
  value       double precision NOT NULL,
  created_at  timestamptz NOT NULL,
  UNIQUE (metric_code, period)
);

GRANT SELECT, INSERT ON bi_metrics TO app_rw;
GRANT SELECT, INSERT ON bi_metric_values TO app_rw;
