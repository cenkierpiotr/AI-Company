-- W48 Task 2: dziennik zasilania org (stanowiska, procesy, RACI) per profil. Idempotencja: klucz (rodzaj, klucz) zapisany raz; bez usuwania.

CREATE TABLE profile_seed_log (
  item_kind  text NOT NULL CHECK (item_kind IN ('position', 'process', 'raci')),
  item_key   text NOT NULL CHECK (length(item_key) BETWEEN 1 AND 200),
  applied_at timestamptz NOT NULL,
  PRIMARY KEY (item_kind, item_key)
);

GRANT SELECT, INSERT ON profile_seed_log TO app_rw;
