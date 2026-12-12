-- Polityki akceptacji (ADR-0025): intencja dopuszczona przez polityke (tryb auto / auto_notify) konczy jako auto_approved.
-- Decyzja nadal wymaga decided_by i decided_at (system:policy-engine), a slad jest w audycie i w approval_auto_actions.
ALTER TABLE intents DROP CONSTRAINT intents_status_check;
ALTER TABLE intents ADD CONSTRAINT intents_status_check CHECK (status IN ('proposed', 'drafted', 'rejected', 'auto_approved'));
