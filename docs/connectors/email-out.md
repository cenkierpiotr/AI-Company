# Wysylka poczty (email-out)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_EMAIL_OUT_ENABLED (włącza tylko `1`)
Tryby: draft, execute (execute tylko za bramką decyzji)
Procesy: order-to-cash, collections
Wersja API: SMTP (RFC 5321)

## Zakres
Pakiet to port lub kod sprzed szablonu konektorów; manifest dodano po audycie, aby pakiet był widoczny w rejestrze i macierzy procesów. Logika pakietu bez zmian.

## Limity i błędy
Szczegóły w kodzie pakietu (`packages/connectors/email-out/src`); błędy dostawcy mapowane na Actionable Error przez SDK tam, gdzie pakiet wykonuje wywołania HTTP.
