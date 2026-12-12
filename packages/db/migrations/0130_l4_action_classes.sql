-- M6-T07: polityka klas czynnosci dopuszczonych do L4. Klasy finansowe, komunikacja z leadami/klientami
-- i usuwanie danych nie moga byc dopuszczone (ograniczenie na poziomie bazy).
CREATE TABLE l4_action_classes (
  class      text PRIMARY KEY CHECK (class ~ '^[a-z][a-z0-9_]{1,63}$'),
  allowed    boolean NOT NULL DEFAULT false,
  reason     text NOT NULL CHECK (length(reason) BETWEEN 10 AND 500),
  audit_id   text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (allowed AND class IN ('finance', 'lead_communication', 'customer_communication', 'data_deletion'))),
  CHECK (NOT allowed OR audit_id IS NOT NULL)
);
