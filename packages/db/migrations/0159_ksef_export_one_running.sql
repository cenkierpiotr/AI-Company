-- T-01 (fala 43): atomowy start biegu eksportu KSeF. Najwyzej jeden bieg w statusie 'running' naraz
-- (wyrazenie stale (true) w indeksie unikalnym czesciowym), takze przy rownoleglych instancjach.
-- Wczesniej: ochrona tylko przez NOT EXISTS + blokade doradcza (READ COMMITTED), co nie domykalo wyscigu.

-- Przed indeksem zamykamy nadmiarowe biegi 'running' (zostaje najnowszy), inaczej CREATE INDEX by sie nie powiodl.
UPDATE ksef_export_runs
   SET status = 'failed', error_code = 'ABANDONED', finished_at = now()
 WHERE status = 'running'
   AND id <> (SELECT id FROM ksef_export_runs WHERE status = 'running' ORDER BY started_at DESC, id DESC LIMIT 1);

CREATE UNIQUE INDEX ksef_export_runs_one_running_idx ON ksef_export_runs ((true)) WHERE status = 'running';
