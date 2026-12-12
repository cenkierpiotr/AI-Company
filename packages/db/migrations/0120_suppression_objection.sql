-- M4-T02: sprzeciw (art. 21 RODO) jako osobny powod na liscie wykluczen, obok wypisania i STOP.
-- Sprzeciw blokuje wysylke tak samo jak wypisanie, ale jest inna podstawa prawna, wiec musi byc rozrozniony.

ALTER TABLE suppression_list DROP CONSTRAINT suppression_list_reason_code_check;
ALTER TABLE suppression_list ADD CONSTRAINT suppression_list_reason_code_check
  CHECK (reason_code IN ('unsubscribe', 'stop_reply', 'objection', 'bounce', 'complaint', 'manual'));

COMMENT ON COLUMN suppression_list.reason_code IS
  'unsubscribe i stop_reply: wypisanie (UŚUDE art. 10), objection: sprzeciw (RODO art. 21), bounce i complaint: adres niedostarczalny, manual: decyzja administratora';
