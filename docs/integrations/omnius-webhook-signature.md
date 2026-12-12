# Podpis webhooka zdjęć Omniusa ze znacznikiem czasu

Endpoint: `POST /api/v1/identity-photos/webhook` (apps/core, `identity-photo/signature.ts`).

## Nowy format (zalecany)
- Nagłówek `X-Nexus-Timestamp`: czas w sekundach epoch (liczba całkowita, do 12 cyfr).
- Nagłówek `X-Nexus-Signature`: `HMAC-SHA256(ENGINE_WEBHOOK_SECRET, "<timestamp>.<surowe body>")` w hex (opcjonalnie z prefiksem `sha256=`).
- Okno: 300 s w obie strony. Poza oknem: 401 (`timestamp_stale`). Porównanie podpisu w stałym czasie.
- Gdy nagłówek timestamp jest obecny, stary format nie jest akceptowany (brak downgrade).

## Zmiana po stronie Omniusa (do wykonania przez zespół Omniusa)
1. Przed wysyłką ustaw `ts = floor(czas_unix_s)`.
2. Podpisz ciąg `ts + "." + body` tym samym sekretem, co dotąd.
3. Dodaj nagłówki `X-Nexus-Timestamp: ts` i `X-Nexus-Signature: <hex>`.
4. Body wysyłaj bajt w bajt tak, jak podpisano.

## Flaga przejściowa
- `ACOS_OMNIUS_WEBHOOK_REQUIRE_TIMESTAMP` nieustawiona (domyślnie): akceptowany stary format (podpis po samym body), serwer loguje ostrzeżenie o przestarzałym formacie.
- `ACOS_OMNIUS_WEBHOOK_REQUIRE_TIMESTAMP=1`: wymagany nowy format, brak nagłówka daje 401 (`timestamp_required`).

Kolejność wdrożenia: 1) wdrożyć core, 2) Omnius przechodzi na nowy format, 3) w logach brak ostrzeżeń o starym formacie, 4) ustawić flagę na `1`.

## Pozostałe zabezpieczenie
Replay w oknie 300 s jest nadal możliwy; skutki ogranicza maszyna stanów (`complete/fail` tylko ze stanu `requested`).
