# SZKIC: Procedura wewnętrznego zgłaszania nieprawidłowości (ai-company-os)

> Status: szkic wygenerowany z pomocą AI i zweryfikowany technicznie względem implementacji. Dokument zatwierdza człowiek (patrz sekcja "Status dokumentu").

## 1. Cel i zakres

Dokument opisuje procedurę wewnętrznego zgłaszania nieprawidłowości w systemie ai-company-os: kanał anonimowy, zabezpieczenie treści zgłoszenia, numer sprawy, potwierdzenie przyjęcia, kontrolę dostępu, poufność, zakaz odwetu, audyt dostępu oraz retencję i usuwanie danych.

Procedura dotyczy zgłoszeń naruszeń prawa, zasad etyki i polityk wewnętrznych. Uwzględnia dyrektywę o ochronie osób zgłaszających naruszenia prawa Unii (2019/1937) oraz dyrektywa 2025/2670. Szczegółowy zakres przedmiotowy doprecyzowuje regulamin instancji.

## 2. Kanał anonimowy

Publiczny formularz `/zgloszenie` działa bez logowania. Zgłaszający nie podaje danych osobowych i nie zakłada konta.

System nie zapisuje adresu IP, identyfikatora sesji ani nagłówka user-agent zgłaszającego, ani w bazie, ani w vaultcie, ani w dzienniku audytu. Nie tworzy trwałego identyfikatora zgłaszającego. Endpoint nie wymaga sesji ani tokenu CSRF, bo token wiązałby zgłoszenie z sesją.

Ochrona przed nadużyciami to limit zgłoszeń liczony w oknach czasowych instancji (5 zgłoszeń na 15 minut), bez licznika per adres IP. Dzięki temu limit nie identyfikuje zgłaszającego.

## 3. Treść zgłoszenia i szyfrowanie

Treść zgłoszenia jest szyfrowana kopertą AES-GCM (wersja, nonce, szyfrogram, tag). Szyfrogram trafia do tabeli `whistle_reports`, a ta sama treść do PII vault, kluczem przypisanym do podmiotu kanału. Jawny tekst nie jest przechowywany.

Usunięcie danych realizuje crypto-shredding, czyli zniszczenie klucza uniemożliwiające odczyt szyfrogramu.

## 4. Numer sprawy

Każde zgłoszenie otrzymuje numer `WH-` z 16 losowymi znakami. Numer nie zawiera danych osobowych. Zgłaszający otrzymuje go w odpowiedzi na wysłanie formularza i może zachować go jako dowód zgłoszenia. System nie zbiera danych kontaktowych.

## 5. Potwierdzenie przyjęcia zgłoszenia

Potwierdzenie przyjęcia następuje w ciągu 7 dni od otrzymania zgłoszenia. Termin konfiguruje ustawienie instancji `whistle_ack_days` (domyślnie 7). Dla każdej sprawy system liczy własny timer `ack_due_at` (dni kalendarzowe w strefie instancji), zerowany po potwierdzeniu przyjęcia przez osobę z rolą compliance.

Status sprawy (`new`, `acknowledged` i kolejne) można sprawdzić po numerze sprawy bez logowania. Odpowiedź nie zawiera treści zgłoszenia.

## 6. Dostęp do zgłoszeń

Treść zgłoszeń odczytuje wyłącznie rola wskazana w ustawieniu `whistle_access_role`: `compliance` (domyślnie) albo `admin`. Rola `compliance` jest osobnym poziomem w hierarchii (viewer, approver, compliance, admin). Pozostałe role nie widzą ani listy, ani treści zgłoszeń. Panel dla compliance znajduje się pod `/compliance/whistle`. Wybór roli `admin` zatwierdza upoważniony organ.

## 7. Poufność i zakaz odwetu

Treść zgłoszenia jest poufna i dostępna tylko osobom upoważnionym do prowadzenia sprawy. Obowiązuje zakaz odwetu wobec osób zgłaszających w dobrej wierze, w tym działań dyscyplinarnych, mobbingu, wykluczenia i odmowy awansu. Przypadki odwetu zgłasza się tym samym kanałem.

## 8. Audyt dostępu

Każdy odczyt zgłoszenia i potwierdzenie przyjęcia zapisuje wpis audytu (kto, kiedy, numer sprawy, operacja) bez treści zgłoszenia. Wpisy audytu o zgłoszeniu anonimowym nie zawierają danych zgłaszającego. Dostęp do dziennika mają role uprawnione. Zmiany `whistle_access_role` i nietypowe wzorce odczytu podlegają okresowemu przeglądowi.

## 9. Retencja i usuwanie

Okres przechowywania ustala polityka instancji zgodnie z przepisami krajowymi wdrażającymi dyrektywę. Po upływie okresu dane usuwa się przez crypto-shredding klucza oraz usunięcie rekordu. Sprawy w toku postępowania wstrzymują usunięcie.

## 10. Status dokumentu

To jest szkic. Zatwierdza go człowiek: zarząd lub inspektor compliance, a przed wdrożeniem wymagane jest zatwierdzenie okresu retencji i regulaminu instancji. Dokument nie jest poradą prawną, interpretacje prawne wymagają konsultacji z radcą prawnym.
