# Pytania do właściciela: co dokładnie i dlaczego (2026-12-02)

Wszystko poniżej to decyzje biznesowe lub prawne. Kod jest gotowy, na razie działa na bezpiecznych wartościach domyślnych. Nic nie blokuje dalszej pracy technicznej.

## 1. Progi dogfoodingu lead-gen (M4-T09)
Co to jest: pilotaż wysyłki maili do potencjalnych klientów (lead-gen) ma twarde limity jakości. Są w `apps/core/src/metrics/leadgen-report.ts` i w `docs/reports/leadgen-thresholds.md`.
Obecne wartości:
- cel pilota: 200 wysłanych pozycji, start od 5 adresów, limity rosną stopniowo,
- twarde odbicia (adres nie istnieje): max 2,0% wysłanych w tygodniu, powyżej tydzień jest oznaczony "wymaga uwagi" i limity przestają rosnąć,
- skargi na spam: 0 dopuszczalnych, jedna skarga wyłącza wysyłkę (kill switch `email-out`) do czasu przeglądu.
Pytanie: czy te trzy liczby (200, 2%, 0 skarg) Ci pasują, czy chcesz inne? Zmiana wymaga Twojej decyzji, tak zapisano w dokumencie.

## 2. Bramki G1, G4, G5 (źle je wcześniej wymieniłem)
- G1 i G5 z fali M2 (filtr narzędzi, kolejka powiadomień) są już zrobione i nie wymagają Twojej decyzji. To były moje pomyłki w nazwie.
- G4 (KSeF, ADR-0011): nie mam dostępu do prawdziwego KSeF (system faktur MF), więc źródło faktur to na razie pliki XML. Pytanie: czy masz konto/token do środowiska testowego KSeF, żebym zweryfikował API? Jeśli nie, zostajemy na XML.
- G5 (ADR-0012, pierwszy ERP): wybrałem samodzielnie Fakturownię (publiczne REST API, konto testowe). Pytanie: czy to akceptujesz, czy używasz innego systemu do zamówień i przyjęć? Z dotychczasowych ustaleń wynika, że dane trzymasz w arkuszach.

## 3. Dostawca SMS i telefonii
Co to jest: moduł kanałów (ADR-0013) ma interfejs SMS/telefon, ale działa tylko jako atrapa (fake). Żeby wysyłać prawdziwe SMS, trzeba wybrać operatora (np. SMSAPI, Twilio) i zaakceptować jego cennik i limity.
Pytanie: czy w ogóle chcesz SMS-y, a jeśli tak, którego dostawcę? Do tego czasu SMS zostaje w trybie szkicu. Dodatkowo SMS-y marketingowe wymagają zgody odbiorcy, rejestr zgód już istnieje.

## 4. Złote reguły prawnika
Co to jest: "złote reguły" to wersjonowane zasady dla 10 działów (finanse, HR, prawny itd.), które silnik polityk egzekwuje. Zmiana reguły wymaga zatwierdzenia człowieka. Reguły z obszarów regulowanych (prawo, księgowość) wg ADR-0013 powinien przejrzeć specjalista.
Pytanie: czy masz prawnika/księgowego, który je zatwierdzi, i które działy mają mieć taki przegląd? Bez tego system pokazuje je jako "niezatwierdzone przez specjalistę".

## 5. MPP i GTU
Tu nie ma już pytania do Ciebie. Zdecydowałem wcześniej (zgodnie z Twoim mandatem): próg MPP (podzielona płatność) = 15 000 PLN brutto, konfigurowalny, lista kodów GTU w `config/mpp-gtu.json` z kwartalnym przeglądem. Daj znać tylko, jeśli chcesz inaczej albo jeśli księgowy to zakwestionuje.

## 6. Zewnętrzny audyt M6-T01
Co to jest: zrobiłem audyt wewnętrzny i drugą opinię modelu AI, ale zewnętrzny audyt bezpieczeństwa przez człowieka/firmę musisz zlecić Ty.
Pytanie: czy chcesz, żebym przygotował pakiet dla audytora (architektura, model zagrożeń, wyniki audytu, instrukcja uruchomienia stagingu)?

## 7. stream-json / minio
Nieaktualne. Zamieniłem minio na adapter S3 (R-05), więc problem zniknął. Do domknięcia w statusie, nic od Ciebie.

## 8. Staging na serwerze testowym
Co to jest: pierwsze realne uruchomienie systemu na serwerze testowym w izolowanym compose (nie produkcja), potem test dymny.
Do uruchomienia potrzebuję: adresu modelu do regresji promptów (`REGRESSION_LLM_URL`), limitów budżetu LLM (`LLM_BUDGET_*`) oraz danych magazynu plików (`MINIO_*`). Sekrety trzymam tylko w `.ai/LOCAL.md`.
Pytanie: czy mogę przyjąć lokalne wartości testowe (np. lokalny model na serwerze testowym, niskie limity budżetu, magazyn plików w kontenerze)? Start dopiero po 06:55, z `nice`.
