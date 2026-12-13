# Port przewoznika (carrier)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_CARRIER_ENABLED (włącza tylko `1`)
Tryby: draft, execute (execute tylko za bramką decyzji)
Procesy: logistics-fulfilment, order-to-cash
Wersja API: port CarrierPort (kontrakt wspolny dla przewoznikow)

## Zakres
Pakiet to port lub kod sprzed szablonu konektorów; manifest dodano po audycie, aby pakiet był widoczny w rejestrze i macierzy procesów. Logika pakietu bez zmian.

## Limity i błędy
Szczegóły w kodzie pakietu (`packages/connectors/carrier/src`); błędy dostawcy mapowane na Actionable Error przez SDK tam, gdzie pakiet wykonuje wywołania HTTP.
