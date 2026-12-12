-- R-14 (F-24): lease zadan running; po padzie workera zadanie wraca do kolejki, limit prob egzekwuje worker.
ALTER TABLE tasks ADD COLUMN locked_until timestamptz;
CREATE INDEX tasks_running_lease_idx ON tasks (locked_until) WHERE state = 'running';
