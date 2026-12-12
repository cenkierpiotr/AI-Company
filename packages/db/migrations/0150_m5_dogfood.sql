-- M5-T08: wskazniki KCS do raportu dogfoodingu oraz kontrola "zero publikacji bez zatwierdzenia czlowieka".
-- Liczniki ponownego uzycia i ulepszenia artykulu (KCS v6) zwiekszane przez aplikacje.

ALTER TABLE kb_articles
  ADD COLUMN kb_reuse_count   integer NOT NULL DEFAULT 0 CHECK (kb_reuse_count >= 0),
  ADD COLUMN kb_improve_count integer NOT NULL DEFAULT 0 CHECK (kb_improve_count >= 0);
GRANT UPDATE (kb_reuse_count, kb_improve_count) ON kb_articles TO app_rw;

-- Kontrola: zwraca wiersze dla kazdej publikacji bez zatwierdzenia czlowieka. Oczekiwany wynik: 0 wierszy.
-- Procedury (M5-T03) sprawdzane dynamicznie, gdy tabela istnieje (migracja T03 moze trafic do main pozniej).
CREATE FUNCTION m5_unapproved_publications()
RETURNS TABLE (kind text, ref text, reason text)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN QUERY
    SELECT 'document'::text, d.number, 'status approved bez zatwierdzenia czlowieka w workflow'::text
    FROM documents d
    WHERE d.status = 'approved'
      AND NOT EXISTS (
        SELECT 1 FROM document_workflows w
        JOIN people p ON p.id = w.decided_by_person_id AND p.kind = 'human'
        WHERE w.document_id = d.id AND w.is_accountable AND w.status = 'approved');
  RETURN QUERY
    SELECT 'kb_article'::text, a.slug, 'published bez recenzji czlowieka'::text
    FROM kb_articles a
    WHERE a.state = 'published'
      AND NOT EXISTS (SELECT 1 FROM people p WHERE p.id = a.reviewed_by_person_id AND p.kind = 'human');
  RETURN QUERY
    SELECT 'sop_proposal'::text, s.id::text, 'accepted bez decyzji czlowieka'::text
    FROM sop_proposals s
    WHERE s.status = 'accepted'
      AND NOT EXISTS (SELECT 1 FROM people p WHERE p.id = s.decided_by_person_id AND p.kind = 'human');
  IF to_regclass('public.procedure_versions') IS NOT NULL THEN
    RETURN QUERY EXECUTE
      $q$SELECT 'procedure_version'::text, v.id::text, 'opublikowana bez zatwierdzenia czlowieka'::text
         FROM procedure_versions v
         WHERE v.status = 'published'
           AND NOT EXISTS (SELECT 1 FROM people p WHERE p.id = v.approved_by_person_id AND p.kind = 'human')$q$;
  END IF;
END
$$;
GRANT EXECUTE ON FUNCTION m5_unapproved_publications() TO app_rw;
