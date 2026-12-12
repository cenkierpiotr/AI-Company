-- M3-T06: zegary statutory dla terminow faktury (platnosc, MPP, korekta).
-- statutory_deadlines (0016) dotad wiazal sie tylko z incydentem; teraz wiersz nalezy do incydentu ALBO faktury.
-- invoice_id bez FK: tabela faktur (M3-T02) powstaje w osobnej gałęzi; referencja logiczna.
ALTER TABLE statutory_deadlines ALTER COLUMN incident_id DROP NOT NULL;

ALTER TABLE statutory_deadlines
  ADD COLUMN invoice_id uuid,
  ADD COLUMN alert_offset_days integer NOT NULL DEFAULT 0 CHECK (alert_offset_days >= 0 AND alert_offset_days <= 30);

ALTER TABLE statutory_deadlines DROP CONSTRAINT statutory_deadlines_kind_check;
ALTER TABLE statutory_deadlines ADD CONSTRAINT statutory_deadlines_kind_check
  CHECK (kind IN ('notify_uodo', 'notify_subjects', 'internal_review', 'payment_due', 'mpp', 'correction'));

-- Dokladnie jeden wlasciciel: incydent albo faktura; rodzaje faktury tylko z invoice_id.
ALTER TABLE statutory_deadlines ADD CONSTRAINT statutory_deadlines_owner_check
  CHECK (
    num_nonnulls(incident_id, invoice_id) = 1
    AND ((invoice_id IS NULL) = (kind IN ('notify_uodo', 'notify_subjects', 'internal_review')))
  );

CREATE UNIQUE INDEX statutory_deadlines_invoice_uq
  ON statutory_deadlines (invoice_id, kind, alert_offset_days) WHERE invoice_id IS NOT NULL;

-- Zapis przez aplikacje (ingest faktury, korekta terminu); uprawnienia incydentow bez zmian.
GRANT INSERT, UPDATE, DELETE ON statutory_deadlines TO app_rw;
