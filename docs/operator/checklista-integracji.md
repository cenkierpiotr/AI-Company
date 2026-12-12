# Checklista integracji ACOS

Wszystkie integracje domyślnie działają w trybie bezpiecznym (`fake` lub `draft`). Przejście na żywo to jawna decyzja właściciela. Szczegóły weryfikacji z dokumentacją: `docs/integrations/*-verification.md`. Nazwy zmiennych: [zmienne-srodowiskowe.md](zmienne-srodowiskowe.md).

## 1. KSeF (konektor tylko odczyt, API 2.0 MF)

**Ustaw:** `KSEF_ENV` (`test`, potem `demo`, `prod` na końcu), `KSEF_CONTEXT_NIP` (10 cyfr), `KSEF_TOKEN` (sekret, min. 8 znaków), opcjonalnie `KSEF_BASE_URL` (https, `*.ksef.mf.gov.pl`).

**Stan:** kontrakt zweryfikowany z OpenAPI, ale nagrania w repo są syntetyczne (brak dostępu do środowiska testowego z tokenem). Nagrywanie tylko na `test`/`demo`, w oknie dziennym, po bramce G4.

**Limity:** metadane 8/s, 16/min, 20/h; pobranie faktury 8/s, 16/min, 64/h. `429` z `Retry-After` jest mapowane na `RATE_LIMITED`. Metadane: zakres maks. 100 dni, strona 10-250, `isTruncated` (10 000) traktowane jako błąd.

**Zweryfikuj na żywo:**
- [ ] `KSEF_ENV=test`: uwierzytelnienie tokenem (challenge, ksef-token, redeem) kończy się sukcesem.
- [ ] Pobranie metadanych za krótki zakres (do 100 dni) zwraca faktury.
- [ ] Pobranie XML faktury po numerze KSeF.
- [ ] Obsługa `429`: klient czeka `Retry-After`, nie wpada w pętlę ponowień.
- [ ] Powtórz na `demo`; `prod` dopiero po zaliczeniu `test` i `demo`.
- [ ] Token i NIP nie pojawiają się w logach.

**Niezweryfikowane / otwarte:** czas życia access tokenu (klient czyta `validUntil`); realne nagrania; limit 20/h na metadane jest niski, a eksport paczek (`POST /invoices/exports`) nie jest zaimplementowany (decyzja przed produkcją); parser FA(3) nie mapuje procedur szczególnych, odwrotnego obciążenia i marży.

Eksport paczek (opcjonalny): `KSEF_EXPORT_ENABLED=1`, opcjonalnie `KSEF_EXPORT_SUBJECTS`, `KSEF_EXPORT_LOOKBACK_DAYS`. Architektura: [ADR-0017](../adr/0017-ksef-export-scheduler.md).

## 2. ERP (tylko odczyt)

**Ustaw:** `ERP_PROVIDER` (`fake` domyślnie; `fakturownia`, `wfirma`, `infakt`, `ifirma`) oraz dane dostawcy:
- Fakturownia: `ERP_FAKTUROWNIA_SUBDOMAIN`, `ERP_FAKTUROWNIA_TOKEN`.
- wFirma: `ERP_WFIRMA_ACCESS_KEY`, `ERP_WFIRMA_SECRET_KEY`, `ERP_WFIRMA_APP_KEY`, opcjonalnie `ERP_WFIRMA_COMPANY_ID`.
- inFakt: `ERP_INFAKT_API_KEY`.
- iFirma: `ERP_IFIRMA_USER`, `ERP_IFIRMA_EXPENSE_KEY` (hex).

**Zweryfikuj na koncie testowym przed produkcją:**
- [ ] Lista faktur kosztowych (PO) zwraca poprawne pozycje, daty i NIP dostawcy.
- [ ] Dokumenty PZ (tam, gdzie API je udostępnia).
- [ ] Obsługa błędów i limitów dostawcy.
- [ ] Punkty niezweryfikowane dla wybranego dostawcy (niżej).

**Niezweryfikowane / ograniczenia:**
- Fakturownia: `/warehouse_documents.json` i pola odpowiedzi PZ, limity.
- wFirma: nagłówki kluczy API (dokumentacja opisuje Basic/OAuth), paginacja `page`/`limit`, `fullnumber` wydatku, powiązanie PZ z PO przez `description`.
- inFakt: pola kosztu, paginacja, limity (dokumentacja za captcha); brak PZ w API.
- iFirma: provider nie dostarcza PO (API nie ma listy wydatków, wywołanie zgłasza jawny błąd); klucz HMAC z hex niejednoznaczny; limity 100/min i 15000/dobę.

Import cykliczny: `ERP_IMPORT_ENABLED=1` (domyślnie wyłączony), opcjonalnie `ERP_IMPORT_LOOKBACK_DAYS`; wymaga migracji do 0158 (atomowy claim kluczy). Architektura: [ADR-0018](../adr/0018-erp-import-pipeline.md).

## 3. Telefonia

**Ustaw:** `ACOS_TELEPHONY_MODE=live` ORAZ niepusta `ACOS_TELEPHONY_ALLOWED_HOSTS` (inaczej cicho `fake`). Sekret HMAC webhooka: `ACOS_TELEPHONY_WEBHOOK_SECRET_<KOD_KANAŁU>` (`SIP_ASTERISK`, `SIP_FREESWITCH`, `SMS_JASMIN`, `SMS_HTTP`).
- Asterisk ARI: `ACOS_ARI_URL`, `ACOS_ARI_USER`, `ACOS_ARI_PASS`, `ACOS_ARI_APP`.
- FreeSWITCH (mod_xml_rpc): `ACOS_FS_URL`, `ACOS_FS_USER`, `ACOS_FS_PASS`.
- FreeSWITCH ESL (opcjonalnie): `ACOS_FS_ESL_ENABLED=1`, `ACOS_FS_ESL_HOST`, `ACOS_FS_ESL_PORT`, `ACOS_FS_ESL_PASS_FILE`.
- Jasmin: `ACOS_JASMIN_URL`, `ACOS_JASMIN_DLR_URL`, `ACOS_JASMIN_USER`, `ACOS_JASMIN_PASS`.
- SMS HTTP: `ACOS_SMS_HTTP_URL`, `ACOS_SMS_HTTP_PATH`, `ACOS_SMS_HTTP_BEARER`, `ACOS_SMS_HTTP_HMAC`.

**Zweryfikuj na żywo (wszystko "niezweryfikowane" przed trybem live):**
- [ ] Hosty bramek są na allowliście; pozostałe są odrzucane.
- [ ] Host z DNS: wszystkie jego adresy (A i AAAA) przechodzą politykę SSRF (połączenie jest przypinane do zwalidowanego IP); sandbox serwera testowego z adresami 100.x ma `ACOS_TELEPHONY_ALLOW_CIDRS`.
- [ ] Asterisk ARI: Basic auth, WebSocket `/events`, `404` z `GET /channels/{id}` jako koniec rozmowy.
- [ ] FreeSWITCH: format odpowiedzi `+OK <uuid>` (mod_xml_rpc).
- [ ] FreeSWITCH ESL: zaimplementowany wg dokumentacji i przetestowany na atrapie TCP; zweryfikuj na żywo auth, `api originate`, `bgapi` (Job-UUID) i limity.
- [ ] Jasmin: callback DLR dostaje `200` z body `ACK/Jasmin`; wartości `stat` dla level 2/3; `/balance` i `/rate`.
- [ ] Jasmin: proxy podpisujące dodaje `x-acos-signature` (Jasmin sam nie podpisuje, trasa callbacku wymaga podpisu).
- [ ] SMS HTTP: podpis HMAC-SHA256 nad `timestamp.body`, okno 300 s (brak pamięci nonce, idempotencja po stronie ujścia).
- [ ] Testowe połączenie i SMS na numer własny.

Architektura (tryby, HMAC, DLR, metryki): [ADR-0019](../adr/0019-telephony-modes-hmac-metrics.md); runbook: [telephony](../runbooks/telephony.md).

## 4. Poczta

**Ustaw:** domyślnie `draft` (nic nie wychodzi). Wysyłka: `MAIL_MODE=smtp` ORAZ `MAIL_REAL_DECISION_REF` (referencja decyzji właściciela, `^[A-Za-z0-9._:-]{1,128}$`), `SMTP_HOST`, `SMTP_FROM`, opcjonalnie `SMTP_PORT` (587), `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`.

**Zweryfikuj:**
- [ ] Wiadomość testowa dociera do własnej skrzynki (nagłówki From/To poprawne).
- [ ] Bez `MAIL_REAL_DECISION_REF` system pozostaje w trybie `draft`.
