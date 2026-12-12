-- Audyt 2026-12-07 (luka 8): separacja obowiazkow w placach. Lista plac pamieta autora (created_by),
-- a baza odrzuca zatwierdzenie przez te sama osobe. Wiersze sprzed migracji maja created_by NULL (SoD niesprawdzalna).
-- INSERT jest juz nadany tabelowo (0327); created_by ustawiany tylko przy INSERT, wiec kolumnowy UPDATE NIE jest nadawany.
-- Uwaga app_rw: ALTER DEFAULT PRIVILEGES z 0000_init nadaje tabelom tez UPDATE/DELETE; 0451 je zdejmuje, ta migracja nie dodaje nowych tabel.

ALTER TABLE payroll_runs ADD COLUMN created_by uuid;
ALTER TABLE payroll_runs ADD CONSTRAINT payroll_runs_sod CHECK (created_by IS NULL OR approved_by IS NULL OR approved_by <> created_by);
