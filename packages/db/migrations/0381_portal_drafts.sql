-- W52 Task 5: portale zewnetrzne, czesc 2 (drafty). Draft nigdy nie jest publikowany: statusy to tylko robocza wersja,
-- oddanie do przegladu czlowieka i odrzucenie (to ostatnie wymaga reviewed_by). Tresc to kody referencyjne tematu i notatki.

CREATE TABLE portal_drafts (
  id          uuid PRIMARY KEY,
  ref         text NOT NULL UNIQUE CHECK (ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  account_id  uuid NOT NULL REFERENCES portal_accounts (id),
  draft_kind  text NOT NULL CHECK (draft_kind IN ('message', 'document_request', 'status_note')),
  topic_code  text NOT NULL CHECK (topic_code ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  note_ref    text CHECK (note_ref IS NULL OR note_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready_for_review', 'discarded')),
  reviewed_by uuid,
  created_at  timestamptz NOT NULL,
  CHECK (status <> 'discarded' OR reviewed_by IS NOT NULL)
);

GRANT SELECT, INSERT ON portal_drafts TO app_rw;
GRANT UPDATE (status, reviewed_by) ON portal_drafts TO app_rw;
