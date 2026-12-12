-- OIC-T10: bramka realnych adapterow kanalow. Domyslnie wylaczone; wlaczenie wymaga
-- odniesienia do decyzji uzytkownika (real_decision_ref, techniczny identyfikator, bez tresci i PII).
ALTER TABLE channels ADD COLUMN real_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE channels ADD COLUMN real_decision_ref text CHECK (real_decision_ref ~ '^[A-Za-z0-9._:-]{1,128}$');
ALTER TABLE channels ADD CONSTRAINT channels_real_needs_decision CHECK (NOT real_enabled OR real_decision_ref IS NOT NULL);
