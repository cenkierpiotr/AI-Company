# ADR-0045: E-podpis (Autenti i XAdES-BES lokalny)

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: plan konektorów IN/OUT (K17), `packages/connectors/esign`, `docs/connectors/esign.md`

## Kontekst
Procesy `legal-contract`, `board-resolution`, `hr-recruitment` potrzebują podpisania dokumentów: wysyłki koperty do zewnętrznego dostawcy e-podpisu oraz lokalnego podpisu własnym kluczem. Konektor jest kierunku `out`, więc obowiązują tryby draft/execute, bramka `executeAllowed` i akceptacja człowieka w strefie `critical`.

## Decyzja
1. Jeden pakiet `packages/connectors/esign` z portem `EsignPort { createEnvelope; status; download }` i dwoma klientami: `AutentiConnector` (REST + OAuth2 `Bearer`) oraz `LocalXadesConnector` (podpis XAdES-BES kluczem z `SecretStore`), plus atrapa `FakeEsignConnector`.
2. Autenti przez wspólny `HttpTransport` i `OAuth2Client`; stała `AUTENTI_API_VERSION` w nagłówku `x-acos-api-version`; retry tylko dla GET i POST z kluczem idempotencji.
3. Idempotencja: `idempotencyKey` (min. 8 znaków) jako `externalId` koperty i deduplikacja w pamięci procesu; dwa razy to samo = jedna koperta (`reused: true`). POST 5xx z kluczem ponawiany.
4. Tryb draft (domyślny) nie wywołuje sieci; tryb execute wymaga `executeAllowed` (fail closed), flagi `ACOS_ESIGN_ENABLED`, `decisionRef` i akceptacji człowieka.
5. XAdES-BES lokalny: skróty sha256 dokumentu i `SignedProperties`, `SigningCertificate` z certyfikatu X.509, RSA i EC (ECDSA `dsaEncoding: ieee-p1363`); weryfikacja wstępna przez `verifyXadesBes`. Klucze z `SecretStore` (`esign:xades:key`, `esign:xades:cert`).

## Konsekwencje
- Brak testu na żywo: fixture'y syntetyczne, ścieżki Autenti oznaczone jako założenie (dokumentacja Stoplight nie odczytana automatycznie 2026-12-12); pierwsze użycie wymaga porównania z dokumentacją i nadpisania `AutentiEndpoints` oraz sandboxu.
- XAdES-BES bez znacznika czasu (T) i danych walidacyjnych (LT) **nie jest podpisem kwalifikowanym do archiwizacji**; do archiwizacji potrzebny certyfikat kwalifikowany i walidacja zewnętrzna.
- Klucz idempotencji w pamięci procesu: restart zeruje, ale klucze idempotencji są przesyłane do dostawcy, więc duplikat nie powstaje po stronie dostawcy.

## Odrzucone alternatywy
- Osobne pakiety Autenti i XAdES: odrzucone, port i walidacja bezpieczeństwa wspólne.
- Podpis PAdES bezpośrednio w PDF: wymaga biblioteki do manipacji PDF; XAdES detaching jest ogólny i działa dla dowolnego formatu dokumentu.
- Osadzenie certyfikatów i danych kluczy w kodzie: odrzucone, wszystko w `SecretStore`.
- Oficjalny SDK Autenti: dodatkowa zależność; wystarczą trzy endpointy przez wspólny transport.

## Ryzyka
- Drift ścieżek i konwencji nagłówków wersji Autenti: wymaga przeglądu przy pierwszym użyciu na żywo.
- Certyfikat XAdES wygaszony lub niepasujący do klucza: `verifyXadesBes` i `X509Certificate` wychwytują błąd, ale nie sprawdzają dat ważności.
- Treść nieufna: nazwy dokumentów i podpisujących uciekane przy emitowaniu XML (test na wstrzyknięcie znaczników).
