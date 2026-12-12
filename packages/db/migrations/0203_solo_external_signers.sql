-- W48 Task 4: zewnetrzni drudzy podpisujacy trybu jednoosobowego (ksiegowy, pelnomocnik, osoba zaufana).
-- Dane osoby leza WYLACZNIE w pii_vault; tu odnosnik person_ref (uuid). Odwolanie zeruje aktywnosc (revoked_at), wiersz zostaje dla sladu.

CREATE TABLE solo_external_signers (
  person_ref uuid NOT NULL,
  role       text NOT NULL CHECK (role IN ('accountant', 'attorney', 'trusted_person')),
  added_at   timestamptz NOT NULL,
  added_by   uuid NOT NULL,
  revoked_at timestamptz,
  CHECK (person_ref <> added_by)
);
-- Jeden aktywny wpis na osobe; po odwolaniu mozna dodac ponownie.
CREATE UNIQUE INDEX solo_external_signers_active_uq ON solo_external_signers (person_ref) WHERE revoked_at IS NULL;

GRANT SELECT, INSERT ON solo_external_signers TO app_rw;
GRANT UPDATE (revoked_at) ON solo_external_signers TO app_rw;
