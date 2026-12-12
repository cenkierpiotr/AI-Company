-- W52 Task 5: portale zewnetrzne, czesc 3 (dziennik odczytow). Kazdy odczyt migawki portalu jest odnotowany; wpisy niezmienne.

CREATE TABLE portal_access_log (
  id         uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES portal_accounts (id),
  view_kind  text NOT NULL CHECK (view_kind IN ('orders', 'purchase_orders', 'application_status')),
  actor_id   uuid NOT NULL,
  created_at timestamptz NOT NULL
);

GRANT SELECT, INSERT ON portal_access_log TO app_rw;
