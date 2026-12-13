# Odczyt KSeF (ksef-read)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: in
Flaga: ACOS_KSEF_READ_ENABLED (włącza tylko `1`)
Tryby: read
Procesy: p2p
Wersja API: KSeF API 2.0 (odczyt)

## Zakres
Pakiet to port lub kod sprzed szablonu konektorów; manifest dodano po audycie, aby pakiet był widoczny w rejestrze i macierzy procesów. Logika pakietu bez zmian.

## Limity i błędy
Szczegóły w kodzie pakietu (`packages/connectors/ksef-read/src`); błędy dostawcy mapowane na Actionable Error przez SDK tam, gdzie pakiet wykonuje wywołania HTTP.
