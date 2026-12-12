-- M5-T08: zero publikacji (dokumenty, KB, SOP) bez zatwierdzenia czlowieka. Wynik poprawny: 0 wierszy.
-- Funkcja z migracji 0150_m5_dogfood.sql. Uzycie: psql -tA -f scripts/checks/no-unapproved-publish.sql
SELECT kind, ref, reason FROM m5_unapproved_publications();
