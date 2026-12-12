-- W52 Task 4: utrzymanie ruchu, czesc 3 (dziennik wykonanych przegladow). Jeden wpis na (plan, data), niezmienny.

CREATE TABLE maint_inspections_log (
  plan_id     uuid NOT NULL REFERENCES maint_inspection_plans (id),
  done_on     date NOT NULL,
  recorded_by uuid NOT NULL,
  created_at  timestamptz NOT NULL,
  PRIMARY KEY (plan_id, done_on)
);

GRANT SELECT, INSERT ON maint_inspections_log TO app_rw;
