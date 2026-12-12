-- P2-4 v5/v7: app_worker nie ma UPDATE na calej tabeli tasks (w tym na payload zadania).
-- Worker modyfikuje tylko kolumny cyklu zycia oraz zapisuje wynik/porazke do osobnych kolumn
-- runtime_result/runtime_failure; tresc zadania (payload) jest tylko do odczytu dla workera.
ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS runtime_result text,
  ADD COLUMN IF NOT EXISTS runtime_failure text;
REVOKE UPDATE ON tasks FROM app_worker;
GRANT UPDATE (state, attempts, locked_until, available_at, runtime_result, runtime_failure) ON tasks TO app_worker;
