-- W51 Task 5: ITSM, zgloszenia IT (wniosek, incydent, zmiana). Bez danych osobowych: zglaszajacy to odnosnik uuid.
-- Termin SLA (due_at) wylicza kod z priorytetu. Jedno zgloszenie na (rodzaj, tytul, zglaszajacy, dzien). Zamkniecie (closed_by) tylko czlowiek; brak DELETE.

CREATE TABLE itsm_tickets (
  id            uuid PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN ('request', 'incident', 'change')),
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  priority      text NOT NULL CHECK (priority IN ('p1', 'p2', 'p3', 'p4')),
  requester_ref uuid NOT NULL,
  opened_on     date NOT NULL,
  status        text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'resolved', 'closed')),
  due_at        timestamptz NOT NULL,
  resolved_at   timestamptz,
  closed_by     uuid,
  closed_at     timestamptz,
  created_at    timestamptz NOT NULL,
  CHECK ((status = 'closed') = (closed_by IS NOT NULL)),
  CHECK ((closed_by IS NULL) = (closed_at IS NULL)),
  CHECK (status NOT IN ('resolved', 'closed') OR resolved_at IS NOT NULL),
  UNIQUE (kind, title, requester_ref, opened_on)
);

GRANT SELECT, INSERT ON itsm_tickets TO app_rw;
GRANT UPDATE (status, resolved_at, closed_by, closed_at) ON itsm_tickets TO app_rw;
