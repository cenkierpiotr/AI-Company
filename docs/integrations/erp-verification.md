# Weryfikacja adapterow ERP z dokumentacja API (F-02, 2026-12-02)

Pakiet: `packages/connectors/erp-adapter` (tylko odczyt). Zrodla pobrane 2026-12-02. Stany: zgodne, poprawione, niezweryfikowane (brak potwierdzenia w dokumentacji lub na zywym koncie; nic nie wymyslono).

| Dostawca | Element | Zrodlo | Stan |
|---|---|---|---|
| Fakturownia | Baza URL `https://<subdomena>.fakturownia.pl` | https://github.com/fakturownia/api (README) | zgodne |
| Fakturownia | Uwierzytelnianie `Authorization: Bearer <token>` (token w URL jako `api_token` jest przestarzaly) | j.w. | zgodne |
| Fakturownia | Lista faktur `/invoices.json`, `income=no`, `include_positions=true`, `period=more` + `date_from`/`date_to` | j.w. | zgodne |
| Fakturownia | Paginacja `page`, `per_page` (max 100) | j.w. | zgodne |
| Fakturownia | Pola faktury: `number`, `issue_date`, `currency`, `oid`, `positions[].code/quantity/quantity_unit/price_net` | j.w. | zgodne |
| Fakturownia | Dostawca na fakturze kosztowej w `buyer_*` (`seller_*` trafia do sekcji Nabywca) | j.w. (sekcja "Dodanie faktury kosztowej") | zgodne |
| Fakturownia | Format kwot ("59,00") i dat (RRRR-MM-DD) | j.w. | zgodne |
| Fakturownia | `/warehouse_documents.json` z `kind=pz` | j.w. (parametry "takie same jak w aplikacji") | niezweryfikowane |
| Fakturownia | Odpowiedz dokumentu magazynowego: `oid`, `invoice_numbers`, `product_code`, `quantity_unit` w `warehouse_actions` | README opisuje tylko pola wysylane (`product_name`, `quantity`, `purchase_price_net`) i powiazanie przez `invoice_ids` | niezweryfikowane |
| Fakturownia | Limity zapytan, kody bledow poza 422 | README nie podaje | niezweryfikowane |
| wFirma | Baza URL `https://api2.wfirma.pl`, akcje `/<modul>/find`, `/get/<id>`, `inputFormat`/`outputFormat=json`, `company_id` | https://doc.wfirma.pl/ (kolekcja Postman `api/collections/10072824/UVJfkvxJ`) | zgodne |
| wFirma | Ksztalt odpowiedzi JSON: `{ "<modul>": { "0": { "<rekord>": {...} }, "parameters": {limit,page,total} }, "status": {"code"} }` | j.w. (rozdzial "Format wymiany danych") | poprawione (kod czytal klucze numeryczne z korzenia) |
| wFirma | Lista PZ: `/warehouse_document_p_z/find` (wczesniej `/warehouse_documents/find`) | j.w. (folder warehouse_documents/p_z) | poprawione |
| wFirma | Pozycje wydatku w `expense_parts` (`good`, `unit`, `count`, `price`); wczesniej `expense_contents` | j.w. (modul expenses) | poprawione |
| wFirma | Kontrahent wydatku jest w formie skroconej (samo `id`): NIP z `/contractors/get/<id>` (`nip`) | j.w. (moduly expenses, contractors) | poprawione |
| wFirma | Kod towaru z `/goods/get/<id>` (`code`); w pozycjach tylko `good.id` | j.w. (moduly goods, warehouse_document_contents) | poprawione |
| wFirma | Ilosc pozycji PZ: `unit_count` (w jednostce pozycji) z `count` jako zapasowym | j.w. | poprawione |
| wFirma | Wydatek w cenach brutto (`tax_evaluation_method=brutto`): `price` nie jest netto, adapter zglasza blad | j.w. | poprawione |
| wFirma | Kody bledow (`AUTH`, `TOTAL REQUESTS LIMIT EXCEEDED`, ...): kod jest teraz w komunikacie | j.w. (sekcja "Komunikaty bledow") | poprawione |
| wFirma | Daty RRRR-MM-DD, `fields`, `conditions` (filtr po stronie serwera mozliwy) | j.w. | zgodne (filtra serwerowego nie uzyto) |
| wFirma | Uwierzytelnianie naglowkami `accessKey`/`secretKey`/`appKey` | dokumentacja opisuje Basic, OAuth 1.0a (PLAINTEXT) i OAuth 2 (Bearer + `oauth_version=2`); naglowkow kluczy nie ma | niezweryfikowane |
| wFirma | Paginacja `find`: `page` (od 1) i `limit` w tresci zapytania `<modul><parameters><page/><limit/>`, nie w URL; odpowiedz `parameters.total` | https://doc.wfirma.pl/ (sekcja "Konstruowanie zapytan find", kolekcja Postman) | poprawione (adapter wysyla POST z JSON `{ "<modul>": { "parameters": { page, limit } } }`; niezweryfikowane na koncie: POST vs GET z trescia, nazwa modulu w tresci dla `warehouse_document_p_z`; ochrona przed powtarzaniem strony zostaje)
| wFirma | Numer wydatku `fullnumber` (brak w tabeli pol wydatku), powiazanie PZ z PO przez `description` (konwencja) | j.w. | niezweryfikowane |
| wFirma | Limity zapytan (wartosci liczbowe) | dokumentacja podaje tylko komunikat limitu | niezweryfikowane |
| inFakt | Host `https://api.infakt.pl`, prefiks `/api/v3` (alias `/v3`) | sondowanie zywego API bez klucza (404 dla nieistniejacej sciezki, 401/403 dla istniejacych); https://api.infakt.pl/v3/ wskazuje https://docs.infakt.pl/ | zgodne |
| inFakt | Naglowek `X-inFakt-ApiKey` | sondowanie: komunikat zmienia sie z "Musisz podac klucz API" na "Klucz API ... nieprawidlowy" | zgodne |
| inFakt | Endpoint `/costs.json` istnieje | sondowanie: 403 "Nie masz uprawnien" (bez waznego klucza) | zgodne |
| inFakt | Paginacja list `limit`/`offset`, domyslnie 10, max 100 | https://github.com/infakt/infakt-mcp (README, uwagi dla agentow) ; https://github.com/infakt/API (odsyla do docs.infakt.pl) | zgodne (adapter: limit 100, koniec przy pustej lub niepelnej stronie) |
| inFakt | Pola kosztu (`entities`, `invoice_date`, `number`, `seller_tax_code`, `services[]`), kwoty w groszach, limity, kody bledow | docs.infakt.pl i swagger.json zwracaja 403 z captcha dla klientow automatycznych (ponowna proba 2026-12-02) | niezweryfikowane |
| inFakt | Dokumenty PZ | brak w API (zalozenie z kodu) | niezweryfikowane |
| iFirma | Baza `https://www.ifirma.pl/iapi`, naglowek `Authentication: IAPIS user=<login>, hmac-sha1=<hex>` | https://api.ifirma.pl/naglowek-autoryzacji/ | zgodne |
| iFirma | Podpis `hmac(klucz, url_bez_query + login + nazwaKlucza + tresc)`, nazwy kluczy `abonent`/`faktura`/`rachunek`/`wydatek` | https://api.ifirma.pl/naglowek-autoryzacji/, https://api.ifirma.pl/niezbe%cc%a8dne-informacje-oraz-wysylanie-z%cc%87a%cc%a8dania/ | zgodne (dodano `ifirmaAuthHeader` z testem) |
| iFirma | Lista wydatkow `/iapi/wydatki/list.json` (uzywana wczesniej) | https://api.ifirma.pl/wystawianie-dokumentu-wydatku/ (ponownie 2026-12-02, w tym wp-json wszystkich 44 stron): tylko POST `zakuptowaruvat.json`, `kosztdzialalnoscivat.json`, `kosztdzialalnosci.json`, `oplatatelefon.json`; strona `lista-faktur` dotyczy wylacznie faktur sprzedazy | poprawione (endpoint listy kosztow nie istnieje w dokumentacji; `listPurchaseOrders` zwraca jawny blad; zywe API zwraca 401 dla kazdej sciezki, wiec sondowanie nic nie rozstrzyga)
| iFirma | Lista dokumentow sprzedazy `GET /iapi/faktury.json` (`dataOd` wymagane, `dataDo`, `strona`, `iloscNaStronie` domyslnie 20; klucz `faktura`; odpowiedz `response.Kod/Informacja/Wynik[]` z `PelnyNumer`, `NIPKontrahenta`, `DataWystawienia`, `Brutto`) | https://api.ifirma.pl/lista-faktur/ | zgodne z dokumentacja, nieuzywane (to sprzedaz, nie PO; brak pozycji) |
| iFirma | Format dat RRRR-MM-DD, kwoty jako liczby | j.w. | zgodne |
| iFirma | Limity 100 zapytan/min, 15000/dobe | https://api.ifirma.pl/ | zgodne (informacyjnie) |
| iFirma | Klucz HMAC jako bajty z hex (dokumentacja pisze o stringu hex zamiast wartosci binarnej, a w przykladzie liczy bajty) | https://api.ifirma.pl/niezbe%cc%a8dne-informacje-oraz-wysylanie-z%cc%87a%cc%a8dania/ | niezweryfikowane (niejednoznaczne) |
| iFirma | Wielkosc liter hex podpisu, kody `Kod` != 0 | brak w pobranych stronach | niezweryfikowane |
| iFirma | Dokumenty PZ | brak w API | zgodne (zwraca `[]`) |

## Skutki i dalsze kroki

- iFirma: dopoki API nie udostepni listy wydatkow, provider `ifirma` nie dostarcza PO. Rejestr nadal go tworzy, a wywolanie zglasza czytelny blad.
- wFirma: przed uzyciem produkcyjnym potwierdzic na koncie testowym naglowki kluczy API, paginacje oraz `fullnumber` wydatku.
- inFakt: po uzyskaniu dostepu do docs.infakt.pl (recznie, captcha) zweryfikowac pola kosztu i paginacje.
- Fakturownia: potwierdzic odpowiedz `/warehouse_documents.json` na koncie testowym.
