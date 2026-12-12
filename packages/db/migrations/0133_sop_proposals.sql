-- M5-T05: propozycje zmian procedur (Continuous SOP Improvement). Agent tylko proponuje; zmiana wersji dopiero po decyzji czlowieka.
-- Bez FK do procedures/procedure_versions (migracja M5-T03 jeszcze nie w main); id procedury i wersji bazowej jako uuid.
-- evidence = identyfikatory zdarzen zrodlowych i liczniki (jsonb), bez danych osobowych i bez tresci poprawek.

CREATE TABLE sop_proposals (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  procedure_id          uuid NOT NULL,
  base_version_id       uuid NOT NULL,
  diff                  jsonb NOT NULL,
  evidence              jsonb NOT NULL,
  status                text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'accepted', 'rejected')),
  decided_by_person_id  uuid REFERENCES people (id),
  decided_at            timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sop_proposals_evidence_events CHECK (
    jsonb_typeof(evidence -> 'event_ids') = 'array' AND jsonb_array_length(evidence -> 'event_ids') >= 1
  ),
  CONSTRAINT sop_proposals_decision_by_human CHECK (
    (status = 'draft' AND decided_by_person_id IS NULL AND decided_at IS NULL)
    OR (status <> 'draft' AND decided_by_person_id IS NOT NULL AND decided_at IS NOT NULL)
  )
);
CREATE INDEX sop_proposals_procedure_idx ON sop_proposals (procedure_id, status);

GRANT SELECT, INSERT ON sop_proposals TO app_rw;
GRANT UPDATE (status, decided_by_person_id, decided_at) ON sop_proposals TO app_rw;
