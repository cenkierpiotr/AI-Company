# ADR 0037: Realny transport dla GUS, VIES i Białej listy

Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)

## Decyzja
Konektory `gus`, `vies`, `whitelist` dostają fabryki oparte o `FetchHttpTransport` z SDK (timeout 20 s, przekierowania tylko w obrębie hosta). Porty bez zmian. GUS: koperta SOAP 1.2 z WS-Addressing zamiast gołego ciała.

## Alternatywy
Biblioteka SOAP (dodatkowa zależność, odrzucona: dwie operacje). Zewnętrzny agregator danych firmowych (koszt, dane poza naszą kontrolą).

## Ryzyka
Brak testu na żywo: kształt koperty GUS, MTOM i ścieżka VIES REST wymagają potwierdzenia. Klucz GUS wyłącznie z konfiguracji. Dane z rejestrów traktowane jako untrusted.
