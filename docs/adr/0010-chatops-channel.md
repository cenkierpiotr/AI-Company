# ADR-0010: Kanał ChatOps zatwierdzeń (M2-T07)

- **Status:** przyjęta (rozstrzygnięcie z planu M2-T07)
- **Data:** 2026-11-30

## Kontekst

Zatwierdzanie pozycji inboxu z telefonu nie może obniżać bezpieczeństwa ani wprowadzać zewnętrznej platformy konwersacyjnej z danymi firmy (dodatkowy procesor danych, art. 28 RODO).

## Decyzja

1. Pierwszym kanałem jest PWA z Web Push oraz potwierdzenie przez jednorazowy kod. Telegram nie wchodzi do M2; wróci dopiero po osobnym spike (osobny ADR) i umowie powierzenia.
2. Powiadomienie push zawiera wyłącznie referencję pozycji (bez treści szkicu). Treść jest pobierana po zalogowaniu.
3. Kod potwierdzenia: 8 znaków, ważny 10 minut, jednorazowy, przechowywany tylko jako HMAC (`approval_codes.code_hash`), powiązany z `payload_hash` szkicu (SHA-256 kanonicznej postaci typu, tainta i payloadu).
4. Zatwierdzenie jest odrzucane, gdy `payload_hash` wyświetlony użytkownikowi, zapisany przy kodzie albo aktualny szkic różnią się od siebie.
5. Pozycje powyżej progu (strefa critical lub `amount_minor` większe od progu) wymagają drugiego czynnika WebAuthn. Challenge WebAuthn to bajty `payload_hash`, więc asercja podpisuje dokładnie zatwierdzaną treść.
6. Powiadomienia przechodzą przez `NotificationDispatcher` (M1-T14): godziny pracy i cisza nocna obowiązują, terminy statutory i alarmy je omijają.

## Konsekwencje

- Brak zależności od zewnętrznego komunikatora; dodatkowy czynnik bez haseł.
- Wysyłka Web Push (VAPID, klucze w `SecretStore`) jest za portem `PushSender`, a konkretna biblioteka może być wymieniona bez zmian domeny.
- Licznik nieudanych prób kodu per pozycja pozostaje do dodania przed produkcją (ograniczenie zgadywania).
