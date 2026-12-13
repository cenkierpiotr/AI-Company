# Import PO/WZ (po-wz-import)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: in
Flaga: ACOS_PO_WZ_IMPORT_ENABLED (włącza tylko `1`)
Tryby: read
Procesy: purchase-to-order, p2p
Wersja API: import plikow CSV/XLSX PO/WZ

## Zakres
Pakiet to port lub kod sprzed szablonu konektorów; manifest dodano po audycie, aby pakiet był widoczny w rejestrze i macierzy procesów. Logika pakietu bez zmian.

## Limity i błędy
Szczegóły w kodzie pakietu (`packages/connectors/po-wz-import/src`); błędy dostawcy mapowane na Actionable Error przez SDK tam, gdzie pakiet wykonuje wywołania HTTP.
