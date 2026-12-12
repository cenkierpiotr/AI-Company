-- M3-T07: ziarnisty log recznych poprawek pol wyciagnietych z dokumentu (Visual Evidence).
-- Wartosci nigdy jawnie: tylko hash starej i nowej wartosci oraz pii_ref (wiersz pii_vault, gdy pole to dane osobowe).
-- Wiersze sa dopisywane, nigdy zmieniane ani kasowane.

CREATE TABLE field_edits (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity     text NOT NULL CHECK (entity ~ '^[a-z][a-z0-9_]{0,63}$'),
  entity_id  uuid NOT NULL,
  field      text NOT NULL CHECK (field ~ '^[a-z][a-z0-9_.]{0,127}$'),
  old_hash   text NOT NULL CHECK (old_hash ~ '^[0-9a-f]{64}$'),
  new_hash   text NOT NULL CHECK (new_hash ~ '^[0-9a-f]{64}$'),
  pii_ref    uuid,
  edited_by  uuid NOT NULL,
  edited_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (old_hash <> new_hash)
);
CREATE INDEX field_edits_entity_idx ON field_edits (entity, entity_id, edited_at DESC);

GRANT SELECT, INSERT ON field_edits TO app_rw;
