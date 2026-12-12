# Do weryfikacji na żywo

Dokument dla operatora. Kod zbudowano na podstawie dokumentacji i atrap serwerów, bo nie było kont testowych. Poniższe pozycje trzeba sprawdzić na żywych kontach lub instancjach przed włączeniem flag w produkcji.

## 1. KSeF 2.0, eksport paczek

- Założone: format URL części paczki, limity 8/16/20, szyfrowanie AES-256-CBC z kluczem opakowanym RSA-OAEP (OpenAPI MF 2.11.0).
- Niesprawdzone: realny URL części paczki, zachowanie przy HTTP 429 i nagłówek Retry-After, odszyfrowanie prawdziwej paczki.
- Jak sprawdzić: na środowisku testowym KSeF wykonać eksport paczki z kilkoma częściami, zapisać URL-e i kody odpowiedzi, odszyfrować i porównać liczbę faktur.
- Zaliczone, gdy: wszystkie części się pobierają, 429 wstrzymuje pobieranie, a liczba faktur w bazie zgadza się ze źródłem.

## 2. ERP

- Założone: paginacja i pola według dokumentacji, konserwatywne limity w `rate-limit.ts`.
- Niesprawdzone: wFirma `find` przez POST z JSON, inFakt (pola kosztów, limit/offset), iFirma (brak listy kosztów, `listPurchaseOrders` zwraca jawny błąd), Fakturownia (realne limity).
- Jak sprawdzić: dla każdego dostawcy uruchomić import niskiego wolumenu, sprawdzić mapowanie pól i paginację, porównać limity z dokumentacją.
- Zaliczone, gdy: dane zgadzają się z systemem źródłowym, brak 429 w normalnym ruchu, błąd iFirmy jest jawny.

## 3. Telefonia

- Założone: Asterisk ARI, FreeSWITCH ESL, Jasmin HTTP z tokenem HMAC `?t=`, generic HTTP.
- Niesprawdzone: zachowanie query w `dlr-url` Jasmina, wymóg TLS (token stały, brak ochrony przed replay), format zdarzeń ARI i ESL.
- Jak sprawdzić: dla każdego kanału wykonać wysyłkę testową, odebrać zdarzenie lub DLR, sprawdzić odrzucenie złego tokenu.
- Zaliczone, gdy: zdarzenia i DLR są odbierane, zły podpis jest odrzucany, błędy są logowane.

## 4. Webhook Omniusa

- Zmiana po stronie Omniusa: podpis HMAC nad `timestamp.body`, nagłówek `x-nexus-timestamp` (instrukcja: `docs/integrations/omnius-webhook-signature.md`).
- Po wdrożeniu po stronie Omniusa ustawić `ACOS_OMNIUS_WEBHOOK_REQUIRE_TIMESTAMP=1`.
- Zaliczone, gdy: poprawny podpis przechodzi, brak lub zły timestamp jest odrzucany.

## 5. Flagi

Włączać po kolei, każdą po pozytywnej weryfikacji odpowiedniej sekcji: `KSEF_EXPORT_ENABLED`, `ERP_IMPORT_ENABLED`, `ACOS_TELEPHONY_MODE`. Domyślnie integracje są wyłączone lub w trybie szkicu. Okno pracy eksportu i importu: 07:00-18:30 Europe/Warsaw.

## 6. Metryki i alerty

- `GET /metrics` wymaga `ACOS_METRICS_TOKEN` (bez niego trasa się nie rejestruje).
- Reguły: `infra/prometheus/rules/acos-integrations.yml`, okno pracy w UTC.
- Liczniki ERP są puste, dopóki import nie zostanie uruchomiony, a znacznik ostatniego sukcesu znika po restarcie do pierwszego udanego biegu.

## Kolejność działań

1. Sprawdzić sekcję 1 i włączyć `KSEF_EXPORT_ENABLED`.
2. Sprawdzić sekcję 2 dla wybranego dostawcy ERP i włączyć `ERP_IMPORT_ENABLED`.
3. Sprawdzić sekcję 3 dla używanego kanału i przełączyć `ACOS_TELEPHONY_MODE`.
4. Uzgodnić zmianę z Omniusem (sekcja 4).
5. Podpiąć Prometheus do `/metrics` i załadować reguły alertów.
