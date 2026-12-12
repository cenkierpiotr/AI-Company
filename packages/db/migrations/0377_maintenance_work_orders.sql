-- W52 Task 4: utrzymanie ruchu, czesc 2 (zlecenia serwisowe). Przestoj (scheduled) i zamkniecie (done) wylacznie przez czlowieka:
-- CHECK wymusza approved_by, dispatch_ref i completed_by. Jedno zlecenie na `ref`.

CREATE TABLE maint_work_orders (
  id           uuid PRIMARY KEY,
  ref          text NOT NULL UNIQUE CHECK (ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  asset_id     uuid NOT NULL REFERENCES maint_assets (id),
  kind         text NOT NULL CHECK (kind IN ('corrective', 'preventive')),
  priority     text NOT NULL CHECK (priority IN ('low', 'normal', 'high')),
  status       text NOT NULL DEFAULT 'reported' CHECK (status IN ('reported', 'planned', 'downtime_proposed', 'scheduled', 'done')),
  planned_date date,
  approved_by  uuid,
  completed_by uuid,
  dispatch_ref text CHECK (dispatch_ref IS NULL OR dispatch_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  created_at   timestamptz NOT NULL,
  CHECK (status NOT IN ('scheduled', 'done') OR (approved_by IS NOT NULL AND dispatch_ref IS NOT NULL)),
  CHECK ((status = 'done') = (completed_by IS NOT NULL))
);

GRANT SELECT, INSERT ON maint_work_orders TO app_rw;
GRANT UPDATE (status, planned_date, approved_by, completed_by, dispatch_ref) ON maint_work_orders TO app_rw;
