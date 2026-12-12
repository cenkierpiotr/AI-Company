# ADR-0014: Podpis elektroniczny dokumentow i pisma z szablonow

Status: przyjety (M5-T06), 2026-12-01

## Kontekst

M5 wprowadza pisma generowane z szablonow oraz podpisywanie dokumentow zatwierdzonych w obiegu (RACI). Dokument ma wersje z haszem SHA-256; wyzwalacz w bazie pozwala jednorazowo wypelnic `signed_by_person_id` i `signature_blob_key`.

## Decyzja

1. Podpis wewnetrzny = SHA-256 pliku PDF + akceptacja czlowieka z kroku Accountable. Podpisujacy musi byc aktywnym czlowiekiem, ktory zatwierdzil ten krok; dokument ma status `approved`; skrot dostarczonego PDF musi rowna sie skrotowi wersji. Rekord podpisu trafia do blobu `signatures/<dokument>/<wersja>.internal.json`, a jego klucz do wersji.
2. Podpis kwalifikowany (XAdES, PAdES) doczepiany jako blob. Kontener musi odwolywac sie do skrotu wersji (hex lub base64), inaczej `VALIDATION_FAILED` i nic nie jest zapisywane.
3. Agent nigdy nie podpisuje: proba konczy sie `FORBIDDEN` i wpisem audytu `document.sign_denied`.
4. Stopka AI w pismach jest doklejana przez kod, nie szablon; edycja szablonu jej nie usuwa. Metadane PDF zawieraja oznaczenie tresci syntetycznej (art. 50 AI Act) i autora (czlowiek lub oznaczony agent).
5. Wersja podpisana jest niezmienna (jednorazowy podpis), kolejna zmiana to nowa wersja.

## Ograniczenia M5 (odlozone)

- Brak walidacji lancucha certyfikatow i statusu odwolania dla podpisu kwalifikowanego: sprawdzamy tylko zwiazanie ze skrotem.
- Generator PDF jest minimalny (Helvetica, polskie znaki sprowadzane do ASCII); pelne czcionki i uklad to kolejny krok.
- Adapter BlobPort do `BlobStore` (Buffer) na poziomie kompozycji.

## Kryterium ponownej oceny

Gdy wiecej niz 10 dokumentow miesiecznie wymaga podpisu kwalifikowanego (raport M5-T08), rozwazyc integracje z dostawca podpisu i pelna walidacje certyfikatow.

## Konsekwencje

Prosty, audytowalny podpis wewnetrzny od razu; sciezka do QES bez zmiany modelu danych.
