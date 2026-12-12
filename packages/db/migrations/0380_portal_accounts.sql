-- W52 Task 5: portale zewnetrzne, czesc 1 (konta). Klient, dostawca, kandydat jako kody referencyjne, bez danych osobowych.
-- Jedno konto na (rodzaj, podmiot). Zmieniac mozna tylko status (zawieszenie). Bez DELETE.

CREATE TABLE portal_accounts (
  id          uuid PRIMARY KEY,
  ref         text NOT NULL UNIQUE CHECK (ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  kind        text NOT NULL CHECK (kind IN ('client', 'supplier', 'candidate')),
  subject_ref text NOT NULL CHECK (subject_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at  timestamptz NOT NULL,
  UNIQUE (kind, subject_ref)
);

GRANT SELECT, INSERT ON portal_accounts TO app_rw;
GRANT UPDATE (status) ON portal_accounts TO app_rw;
