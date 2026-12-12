# ADR 0020: DRAFT_FALLBACK_SUBJECT i crypto-shredding odbiorcy

Status: do decyzji produktowej (3.12.2026)

## Kontekst
Przegląd fal 28-31 (pkt 11) wskazał dwie kwestie RODO: stały temat zastępczy wiadomości szkicu oraz brak crypto-shreddingu danych odbiorcy po żądaniu usunięcia.

## Decyzja tymczasowa
Temat zastępczy pozostaje stałym ciągiem bez danych osobowych. Dane odbiorcy są usuwane przez istniejącą ścieżkę retencji, bez klucza per odbiorca.

## Do rozstrzygnięcia przez właściciela
Czy wprowadzić klucz szyfrujący per odbiorca (crypto-shredding), co wymaga migracji i zmiany modelu przechowywania. Do czasu decyzji i DPIA zakres nie jest wdrażany.
