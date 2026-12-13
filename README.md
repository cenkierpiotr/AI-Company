<p align="center"><img src="docs/readme-assets/banner.svg" alt="AI Company OS" width="100%"></p>

**Język / Language:** **🇵🇱 Polski** · [🇬🇧 English](README.en.md)

<!-- FILM-YT-TOP:START -->
[![Film: AI Company OS](docs/readme-assets/film-miniatura.jpg)](https://youtu.be/_n0QjtwskdQ)

**[Obejrzyj film (8:42)](https://youtu.be/_n0QjtwskdQ)**
<!-- FILM-YT-TOP:END -->

# 🏢 AI Company OS: zespół asystentów AI, a Ty ustalasz zasady

**Jeden panel, w którym asystenci AI prowadzą codzienną pracę firmy, a Ty decydujesz, co mają robić sami i gdzie chcesz powiedzieć "tak". Każdy krok zostaje w audycie, a awaryjny wyłącznik jest zawsze pod ręką.**

![status](https://img.shields.io/badge/status-implementacja%20w%20falach-orange) ![tryb](https://img.shields.io/badge/tryb%20dzi%C5%9B-draft%20(polityki%20akceptacji%3A%20flaga%20domy%C5%9Blnie%20off)-F9A825) ![TypeScript](https://img.shields.io/badge/TypeScript-Node%2024-3178C6) ![Postgres](https://img.shields.io/badge/Postgres-17%20%2B%20pgvector-336791) ![Docker](https://img.shields.io/badge/Docker-Compose-2496ED) ![WCAG](https://img.shields.io/badge/WCAG-2.2%20AA-5E35B1) ![repo](https://img.shields.io/badge/repo-prywatne-lightgrey)

*Interfejs jest po polsku. Zrzuty i GIF-y pokazują dane syntetyczne fikcyjnej firmy Medium Company. Portrety agentów są syntetyczne i mają etykietę AI.*

**Skróty:** [Historia](#-historia-wtorek-w-firmie-z-zespołem-ai) · [Problem](#-problem) · [Rozwiązanie](#-rozwiązanie) · [Dowody](#-dowody) · [Bezpieczeństwo](#-bezpieczeństwo-i-audyt) · [Dla kogo](#-dla-kogo-a-dla-kogo-jeszcze-nie) · [Film](#-film) · [Technicznie](#-część-techniczna) · [FAQ](#-faq) · [Kontakt](#-kolejny-krok)

## 📑 Spis treści

1. [Historia: wtorek w firmie z zespołem AI](#-historia-wtorek-w-firmie-z-zespołem-ai)
2. [Problem: kto naprawdę wysyła przelew](#-problem)
3. [Ile to kosztuje](#-ile-to-kosztuje)
4. [Rozwiązanie: AI pracuje, Ty ustalasz zasady](#-rozwiązanie)
5. [Dowody: zrzuty i przepływy](#-dowody)
6. [Bezpieczeństwo i audyt](#-bezpieczeństwo-i-audyt)
7. [Dla kogo, a dla kogo jeszcze nie](#-dla-kogo-a-dla-kogo-jeszcze-nie)
8. [Film](#-film)
9. [Część techniczna](#-część-techniczna)
10. [FAQ](#-faq)
11. [Kolejny krok](#-kolejny-krok)
12. [Dokumentacja](#-dokumentacja)

---

## 🌅 Historia: wtorek w firmie z zespołem AI

*Ilustracja pomysłu, nie opis wdrożenia u klienta. Postacie są fikcyjne.*

Marta prowadzi małą firmę usługową: kilkanaście osób, kilkudziesięciu klientów, stos faktur, maili i umów. Do tej pory jej wtorek wyglądał tak: od rana odpowiada na pytania klientów, w południe szuka w skrzynce faktury, której nikt nie umie znaleźć, a wieczorem dopisuje szkice ofert, bo "nikt inny tego nie zrobi tak jak ona". Strategia firmy czeka na weekend, który i tak się nie zdarza.

Z AI Company OS jej wtorek wygląda inaczej. Zamiast kolejnych narzędzi ma **jeden panel i zespół asystentów AI**, z których każdy ma swoją rolę: ktoś od faktur i płatności, ktoś od sprzedaży i ofert, ktoś od obsługi klientów, ktoś od umów i terminów. Marta widzi ich w "Biurze", jak w prawdziwym biurze: kto pracuje, kto czeka, co skończył.

- **Rano** asystent od obsługi klienta ma gotowe odpowiedzi na wczorajsze zapytania. Marta w kilka minut przegląda to, co sama zaznaczyła jako wymagające jej oka, a resztę zostawia asystentowi.
- **W południe** asystent od finansów dopasował faktury do zamówień i przygotował listę przelewów. Marta ustawiła sobie, że płatności powyżej wybranej kwoty chce zatwierdzać sama, a drobne rozliczenia mają iść bez niej.
- **Po południu** asystent od sprzedaży przygotował trzy oferty. Jedną Marta poprawia, dwie wychodzą dalej.
- **Wieczorem** w raporcie widzi, co zrobiono, co poszło samo, co czekało na jej zgodę i dlaczego. Gdy coś ją zaniepokoi, jednym przyciskiem zatrzymuje agenta, a gdy trzeba, całą firmę.

**Ból:** za dużo ręcznej pracy, rozproszone narzędzia, brak pewności, co poszło na zewnątrz i kto za to odpowiada. **Zmiana:** jeden panel, asystenci w rolach, pełen ślad każdego kroku. **Efekt:** właściciel wraca do kierowania firmą, a nie do gaszenia pożarów, i sam wyznacza granicę między tym, co robi AI, a tym, co chce zobaczyć osobiście.

## 🧭 Czym jest AI Company OS

**AI Company OS to panel do prowadzenia firmy wspólnie z zespołem asystentów AI.** Daje im role (finanse, sprzedaż, HR, prawo, obsługa klienta i kolejne działy), jedno miejsce pracy, uprawnienia i pamięć o tym, co zrobili. Pomaga w trzech rzeczach:

1. **Odciąża z wolumenu pracy:** maile, faktury, oferty, dokumenty, rutynowe zadania.
2. **Daje kontrolę nad granicami:** to Ty ustalasz, w których miejscach AI działa samo, a w których chcesz zatwierdzać.
3. **Zostawia dowody:** każde zdarzenie trafia do audytu, który da się pokazać księgowemu, klientowi albo urzędowi.

> **Uczciwie o stanie dzisiejszym.** Nadzór człowieka jest tu projektowany jako **Twoja decyzja**, a nie narzucony tryb. Konfigurowalne **polityki akceptacji** (tryby: automatycznie, automatycznie z powiadomieniem, wymaga akceptacji; per kategoria akcji, agent i próg), presety i macierz w Ustawieniach są **zaimplementowane** ([ADR-0025](docs/adr/0025-polityki-akceptacji.md), specyfikacja). Flaga `approval_policies` jest jednak **domyślnie wyłączona na istniejących instancjach**: zachowują one dotychczasowy tryb draft, w którym agent przygotowuje szkic, a Ty go zatwierdzasz, do końca dogfoodingu. Płatności, deklaracje podatkowe i usuwanie danych zawsze wymagają Twojej zgody, o ile osobno jej wprost nie zmienisz (usuwanie danych nigdy).

## 😩 Problem

Wyobraź sobie wtorek rano. Agent AI w minutę przygotował przelew do dostawcy, mail do klienta i szkic umowy. Wszystko wygląda dobrze. Pytanie brzmi: **kto to naprawdę wyśle i na czyją odpowiedzialność?**

Większość firm, które wprowadzają AI, trafia na te same trzy ściany:

- **Kto naprawdę klika "wyślij".** Jedne narzędzia robią za dużo samodzielnie, inne tylko podpowiadają, a między nimi jest szara strefa, w której nikt nie wie, co poszło na zewnątrz z własnej inicjatywy modelu.
- **Chaos narzędzi.** Jeden asystent do maili, drugi do faktur, trzeci do rekrutacji, czwarty do prawa. Każdy ma własne logowanie, własne uprawnienia i własną historię. Właściciel nie ma jednego miejsca, w którym widzi, co robi cała firma.
- **Brak śladu.** Gdy coś pójdzie źle, nie da się odtworzyć, kto zaproponował, kto zatwierdził i na podstawie jakich danych. W rozmowie z księgowym, klientem albo urzędem zostaje tłumaczenie "tak wyszło z systemu".

## 💸 Ile to kosztuje

Ten ból ma konkretne skutki, nawet jeśli nikt ich nie liczy na bieżąco:

- **Czas właściciela.** Zamiast decydować o kierunku firmy, sprawdza wszystko ręcznie, bo nie ufa narzędziom, których nie widzi.
- **Ryzyko jednej pomyłki.** Przelew na zły rachunek, mail do niewłaściwego odbiorcy, dokument podpisany nie tą osobą. Jedna taka sprawa kasuje oszczędność z miesięcy automatyzacji.
- **Odpowiedzialność bez dowodów.** Gdy kontrola albo klient zapyta "kto to zatwierdził", brakuje zapisu, który by to wykazał.
- **Blokada wdrożenia AI.** Firmy, które nie mają nadzoru, wolą nie używać AI w ważnych sprawach. Płacą więc za narzędzia, a korzystają z nich w drobiazgach.

## ✅ Rozwiązanie

**AI Company OS oddziela pracę od decyzji o zgodzie, a granicę między nimi ustalasz Ty.** Asystenci AI pracują w rolach (finanse, sprzedaż, HR, prawo, obsługa klienta i kolejne działy). Docelowo wybierasz, które kategorie akcji idą automatem, a które czekają na Twoje "tak". Na istniejących instancjach wszystko, co ma skutek na zewnątrz, nadal jest szkicem do zatwierdzenia (tryb draft), dopóki nie włączysz flagi `approval_policies`; wtedy granice ustawiasz sam w politykach akceptacji.

- 📥 **Skrzynka decyzji.** Jedno miejsce na wszystkie sprawy czekające na Ciebie. Każda karta pokazuje odbiorcę i skutek zatwierdzenia, a sprawy są podzielone na trzy strefy jak sygnalizacja świetlna: krytyczna, uwaga, rutyna. Rutynę zatwierdzasz paczkami.
- 🧑‍💼 **Zatrudnianie zamiast konfigurowania.** Firma zaczyna lekko i rośnie przez "zatrudnianie" ról i agentów z biblioteki 418 person. Dziś każde zatrudnienie wymaga zgody człowieka.
- 🧩 **Własny pracownik.** Brakuje roli, której nie ma w bibliotece? Opisz stanowisko i obowiązki, a agent HR przygotuje projekt pracownika: zakres, minimalne uprawnienia i zasady akceptacji (płatności, usuwanie danych i umowy zawsze czekają na człowieka). Projekt jest szkicem, zatwierdzasz go Ty. Funkcja jest domyślnie wyłączona ([ADR-0026](docs/adr/0026-wlasny-pracownik-ai-hr.md)).
- 🏢 **Biuro.** Mapa działów i biurek agentów. Widać, kto jest aktywny, kto bezczynny, a kto czeka na zgodę, i można wstrzymać dowolnego agenta jednym przyciskiem.
- 🛑 **Stop.** Awaryjny wyłącznik na hali: agenci przestają brać nowe zadania i tworzyć szkice, a zatrzymane zadania wracają do kolejki.
- 📒 **Audyt jak księga bez wyrwanych kartek.** Każde zdarzenie jest zapisane w łańcuchu skrótów, którego nie da się po cichu przerobić.

**Dwie rzeczy zostają zawsze, niezależnie od ustawień: e-podpis należy wyłącznie do człowieka, a każdy krok trafia do audytu.** Agent, który spróbuje podpisać, dostaje odmowę, a próba trafia do audytu. Awaryjny wyłącznik (Stop) działa zawsze.

## 🖼️ Dowody

### Zrzuty ekranu

Wszystko poniżej to prawdziwy interfejs na danych syntetycznych.

| | |
| :---: | :---: |
| <img src="docs/readme-assets/01-pulpit.webp" alt="Pulpit z paskiem KPI" width="100%"><br>**Pulpit:** KPI i to, co czeka na Twoją zgodę | <img src="docs/readme-assets/04-skrzynka-decyzji.webp" alt="Skrzynka decyzji" width="100%"><br>**Skrzynka decyzji:** trzy strefy ryzyka |
| <img src="docs/readme-assets/02-biuro.webp" alt="Biuro: mapa działów" width="100%"><br>**Biuro:** działy i biurka agentów | <img src="docs/readme-assets/03-biuro-panel-agenta.webp" alt="Panel agenta" width="100%"><br>**Panel agenta:** stan, uprawnienia, wstrzymanie |
| <img src="docs/readme-assets/06-zatrudnij-agenta.webp" alt="Kreator zatrudnienia: rola" width="100%"><br>**Zatrudnianie, krok 1:** rola | <img src="docs/readme-assets/07-zatrudnij-persona.webp" alt="Kreator zatrudnienia: persona" width="100%"><br>**Zatrudnianie, krok 2:** persona z biblioteki 418 |
| <img src="docs/readme-assets/08-raport.webp" alt="Raport" width="100%"><br>**Raport:** co wyszło, co czeka | <img src="docs/readme-assets/09-zespol-ai.webp" alt="Zespół AI" width="100%"><br>**Zespół AI:** kto za co odpowiada |
| <img src="docs/readme-assets/11-finanse-ksiega.webp" alt="Finanse i księga" width="100%"><br>**Finanse i księga** | <img src="docs/readme-assets/14-compliance.webp" alt="Compliance" width="100%"><br>**Compliance** |
| <img src="docs/readme-assets/15-ustawienia.webp" alt="Ustawienia" width="100%"><br>**Ustawienia:** opcje domyślnie wyłączone (macierz polityk akceptacji za flagą `approval_policies`) | <img src="docs/readme-assets/17-kill-switch.webp" alt="Kill switch" width="100%"><br>**Kill switch** z zapisem w audycie |

<p align="center">
<img src="docs/readme-assets/01-pulpit-mobile.webp" alt="Pulpit na telefonie" width="30%">
<img src="docs/readme-assets/04-skrzynka-decyzji-mobile.webp" alt="Skrzynka decyzji na telefonie" width="30%">
</p>

*Wersja mobilna: zatwierdzasz sprawy z telefonu.*

### Cztery role, cztery przepływy

**👔 Właściciel.** Pulpit z KPI i skrzynka decyzji. Ustala zasady i ma ostatnie słowo tam, gdzie je sobie zastrzeże: zaakceptuj, odrzuć albo popraw propozycję agenta.

![Przepływ właściciela](docs/readme-assets/flow-wlasciciel.gif)

**🧭 Kierownik.** Biuro z działami, panel agenta i zatwierdzanie rutyny paczkami, także skrótami klawiszowymi. Eskaluje do właściciela to, co go przerasta.

![Przepływ kierownika](docs/readme-assets/flow-kierownik.gif)

**🧑‍🤝‍🧑 AI HR.** Proponuje role i agentów z biblioteki 418 person. Kreator w czterech krokach (rola, persona, uprawnienia, podsumowanie) kończy się dziś prośbą o zgodę człowieka, nie samodzielną decyzją.

![Przepływ AI HR](docs/readme-assets/flow-ai-hr.gif)

**🧩 Mały zespół i własny pracownik.** Kreator „Kogo Ci brakuje?” (cztery pytania, rekomendacja, przycisk Zastosuj) ustawia zasady akceptacji i przygotowuje szkice zatrudnienia czterech ról biurowych. Formularz „Zatrudnij własną rolę” tworzy szkic z minimalnymi uprawnieniami; zatwierdzenie wysyła wniosek do Skrzynki, a pracownik powstaje dopiero po decyzji człowieka. Nic nie włącza się samo.

**🔧 Administrator.** Ustawienia, przełączniki opcjonalnych integracji, akredytacje agentów, audyt i kill switch.

![Przepływ administratora](docs/readme-assets/flow-admin.gif)

## 🔐 Bezpieczeństwo i audyt

Kontrola nie jest dodatkiem. Jest konstrukcją systemu.

- 📝 **Ty ustalasz, co wymaga Twojej zgody.** Każdy rodzaj akcji wychodzącej (mail, płatność, deklaracja, publikacja) ma tryb: automat, automat z powiadomieniem albo wymagana akceptacja. Szczegóły w sekcji [Polityki akceptacji](#-polityki-akceptacji) poniżej.
- ✍️ **E-podpis tylko człowieka (zawsze).** Próba agenta kończy się odmową i zdarzeniem w audycie.
- ⏱️ **Tarcie przy sprawach krytycznych.** Płatności i finanse są zawsze w strefie krytycznej: zatwierdzenie wymaga chwili namysłu (3 sekundy odliczania) i przejrzenia sekcji z danymi. Po zatwierdzeniu masz 5 sekund na cofnięcie.
- 👥 **Dwie osoby dla najwyższego ryzyka.** Zatrzymanie agenta o krytycznej klasie ryzyka wymaga w rdzeniu systemu drugiej osoby i kodu ważnego godzinę.
- 🔑 **Klucz bezpieczeństwa (WebAuthn) opcjonalnie.** Przy zatwierdzaniu zdalnym przez czat sprawy krytyczne i wysokie kwoty mogą wymagać też klucza. To opcja do włączenia.
- 🛑 **Kill switch (zawsze).** Globalnie, dla agenta albo dla konektora, z zapisem w audycie.
- 🧾 **Audyt z łańcuchem skrótów (zawsze).** Aplikacja nie ma uprawnień do zmiany ani kasowania zapisów, a głowa łańcucha jest kotwiczona poza bazą.
- 🔒 **Dane osobowe są szyfrowane obowiązkowo.** Każda osoba ma własny klucz. Usunięcie danych niszczy klucz (crypto-shredding), więc dane stają się nieczytelne również w kopiach.
- 🙈 **Maskowanie przed modelem.** Dane osobowe są maskowane, zanim trafią do modelu. Brama LLM nie wysyła ich do dostawcy bez wpisanej umowy powierzenia.
- 🚦 **Akredytacja agentów domyślnie wyłączona.** Automatyczna akredytacja jest opcją administratora, a agent o krytycznej klasie ryzyka nigdy nie jest akredytowany automatycznie.
- 🏷️ **Treści AI są domyślnie oznaczane**, a portrety agentów są syntetyczne z etykietą AI.
- 🧪 **Testy adwersaryjne.** Ponad 400 scenariuszy ataków. Uczciwie: sprawdzano je na symulowanym modelu, który ulega pułapkom, nie na żywym modelu.

### 🎚️ Polityki akceptacji

Nie każda czynność wymaga Twojego kliknięcia. Dla każdej kategorii akcji (mail wewnętrzny i zewnętrzny, płatność, deklaracja podatkowa, publikacja, umowy, rekrutacja, usuwanie danych, zadania operacyjne, porządki w bazie wiedzy) wybierasz jeden z trzech trybów:

- **auto**: agent wykonuje akcję od razu, a w audycie zostaje ślad z regułą, która ją dopuściła;
- **auto_notify**: agent wykonuje akcję i od razu informuje Cię o tym;
- **require_approval**: akcja czeka w skrzynce decyzji na Twoją akceptację.

Zamiast ustawiać wszystko ręcznie, możesz zacząć od presetu: **Pełna swoboda** (domyślny dla nowych instalacji, po ekranie zgody przy pierwszym uruchomieniu), **Zrównoważony** albo **Ostrożny** (wszystko wychodzące wymaga akceptacji, czyli dawny tryb draft). Macierz kategorii i trybów edytujesz w Ustawieniach, w panelu Akceptacje. Polityki można zawęzić do agenta albo do progu kwoty, a każda zmiana wymaga roli admin, powodu i trafia do audytu. Agent nie ma ścieżki zapisu do polityk.

Twarde podłogi, których żaden preset ani ustawienie nie wyłączy:

- **Usuwanie danych** zawsze wymaga akceptacji, bo zniszczenie klucza (crypto-shredding) jest nieodwracalne.
- **E-podpis wykonuje wyłącznie człowiek.** Próba agenta kończy się odmową i wpisem w audycie.
- **Płatności i deklaracje** domyślnie wymagają akceptacji nawet w presecie Pełna swoboda. Tryb auto włączysz dopiero po osobnym, jawnym potwierdzeniu skutków prawnych, a dobowe limity nadal obowiązują.
- Kill switch, kwarantanna niezaufanej treści, ochrona przed podmianą rachunku, audyt z łańcuchem skrótów i limity działają zawsze, także w trybie auto.

Status wdrożenia: mechanizm jest zaimplementowany, a flaga `approval_policies` jest domyślnie wyłączona na istniejących instancjach (zachowują one dotychczasowy tryb z akceptacją wszystkiego) do końca dogfoodingu. Decyzja: [ADR-0025](docs/adr/0025-polityki-akceptacji.md), runbook: [approval-policies](docs/runbooks/approval-policies.md).

### 🧑‍💼 AI do wsparcia szefa (mała obsada)

Szef bez zespołu nie musi zostawać sam z całą papierologią. Dostaje małą obsadę pracowników AI:

- **Asystent szefa**: poczta, kalendarz, przypomnienia, poranny skrót dnia;
- **Sekretarz dokumentów i umów**: porządkuje dokumenty, przygotowuje szkice i pilnuje listy umów do podpisu;
- **Referent obiegu faktur**: rozpoznaje faktury i przygotowuje je do Twojej akceptacji;
- **Recepcja**: kwalifikuje zapytania i proponuje terminy spotkań.

Kreator "którego pracownika AI Ci brakuje" zadaje cztery pytania tak/nie (poczta i terminy, dokumenty i umowy, faktury do akceptacji, zapytania i spotkania), a w odpowiedzi rekomenduje obsadę.

Płatności, usuwanie danych i e-podpis zawsze czekają na człowieka. Preset tylko rekomenduje: niczego nie włącza sam, a ustawienia akceptacji zmieniasz w panelu Akceptacje.

Decyzja: [ADR-0027](docs/adr/0027-preset-ai-wsparcie-szefa.md), specyfikacja: preset AI do wsparcia szefa. Flaga: `SMALL_TEAM_ENABLED` (domyślnie wyłączona).

## 🎯 Dla kogo, a dla kogo jeszcze nie

**Dla Ciebie, jeśli:**

- prowadzisz małą lub średnią firmę i chcesz, żeby AI wzięło na siebie wolumen pracy, a Ty sam wyznaczasz, gdzie chcesz zatwierdzać,
- potrzebujesz jednego miejsca, w którym widać wszystkich asystentów, ich uprawnienia i to, co czeka na zgodę,
- musisz umieć wykazać, kto zaproponował, a kto zatwierdził,
- jesteś zespołem technicznym, który buduje własne wdrożenie na gotowej, audytowalnej podstawie.

**Jeszcze nie dla Ciebie, jeśli:**

- szukasz gotowego produktu na jutro: to **faza implementacji w falach**,
- chcesz już dziś, żeby AI wysyłało maile i płatności samo: na istniejących instancjach działa domyślnie tryb draft, a polityki akceptacji (wybór, co idzie automatem) są za flagą `approval_policies`, domyślnie wyłączoną.

**Uczciwy status:**

- Istniejące instancje działają domyślnie w **trybie draft**: moduły działowe i integracje są domyślnie wyłączone, a akcje wychodzące są szkicami do zatwierdzenia. **Konfigurowalne polityki akceptacji są zaimplementowane, ale flaga `approval_policies` jest domyślnie wyłączona na istniejących instancjach do końca dogfoodingu.**
- Demo działa na **danych syntetycznych**. System **nie został jeszcze zweryfikowany na prawdziwej firmie**, a wartość biznesowa nie jest potwierdzona.
- KSeF sprawdzono tylko na nagraniach syntetycznych, bez weryfikacji na żywo.
- Zewnętrzny audyt bezpieczeństwa: zakres i pakiet dla audytora są gotowe, wyniku jeszcze nie ma.
- Baza nie używa RLS (izolacja przez role i uprawnienia). To otwarta decyzja w roadmapie.
- Umowy powierzenia z dostawcami modeli i akredytacje uzupełnia właściciel firmy.

## 🎬 Film

<!-- FILM-YT-SECTION:START -->
[![Film: AI Company OS](docs/readme-assets/film-miniatura.jpg)](https://youtu.be/_n0QjtwskdQ)

Film (około 9 minut) pokazuje system w działaniu: od skrzynki decyzji, przez zatrudnianie agenta, po kill switch i audyt. [Obejrzyj na YouTube](https://youtu.be/_n0QjtwskdQ). Opis produktu i materiały: [piotr.cenkier.pl/aplikacje/ai-company-os](https://piotr.cenkier.pl/aplikacje/ai-company-os).
<!-- FILM-YT-SECTION:END -->

## 🧰 Część techniczna

Dla osób, które chcą zajrzeć pod maskę. Część nietechniczna kończy się tutaj.

### Architektura

![Architektura AI Company OS](docs/readme-assets/architecture.svg)

Monorepo pnpm w TypeScript (Node >= 24, [ADR-0001](docs/adr/0001-monorepo-pnpm-typescript.md)). Źródłem prawdy jest Postgres, a NATS dostarcza zdarzenia i zadania, ale prawdy nie przechowuje ([ADR-0004](docs/adr/0004-nats-not-source-of-truth.md)). Brama LLM i Presidio działają w kontenerze `core` ([ADR-0005](docs/adr/0005-llm-gateway.md), [ADR-0006](docs/adr/0006-presidio-sidecar.md)), reguły wykonuje silnik reguł ([ADR-0007](docs/adr/0007-rules-engine.md)).

### Stos

| Warstwa | Technologia |
| :--- | :--- |
| Język, narzędzia | TypeScript, Node >= 24, pnpm, vitest, eslint |
| Serwer | Fastify (`apps/core`), interfejs Next.js w tym samym procesie ([ADR-0008](docs/adr/0008-ui-in-core.md)) |
| Baza | Postgres 17 z pgvector, czysty SQL i postgres.js, bez ORM ([ADR-0002](docs/adr/0002-orm-migrations.md)) |
| Zdarzenia | NATS 2.10 JetStream |
| Bloby | magazyn z API S3 (usługa `minio`, faktycznie SeaweedFS, [ADR-0015](docs/adr/0015-blobstore-minio.md)) |
| Monitoring (profil `monitoring`) | Prometheus, Alertmanager, blackbox, node exporter, exporter NATS; dashboard Grafany w `infra/grafana` |
| Uruchomienie | Docker Compose (`infra/compose`), instalator `infra/install` |

Aplikacje (`apps/`): `core`, `agent-worker`, `web`, `mcp-server` (`acos-mcp`), `studio`. Pakiety (`packages/`): `connectors`, `contracts`, `crypto`, `db`, `guardrails`, `storage`, `testing`.

### Moduły działowe

Każdy moduł (`apps/core/src/<dzial>`) ma flagę `<MODUL>_ENABLED`, domyślnie wyłączoną (włącza tylko `1`), działa w trybie draft z portami fake i dziś zostawia akcje wychodzące jako szkice do zatwierdzenia ([ADR-0023](docs/adr/0023-kolejnosc-dzialow-i-tryb-draft-fal-47-53.md), [ADR-0024](docs/adr/0024-moduly-dzialowe-fal-48-54.md)).

Moduły: agile, authorities, bhp-esg, bi, board, budgeting, change-mgmt, collections, controls, crm, facilities, group, hr, industry, insurance, internal-audit, investor-relations, isms, itsm, knowledge-mgmt, lean-sixsigma, ledger, legal, logistics, maintenance, marketing, payroll, pmo, policies, portals, pr-comms, procurement, production, profiles, projects, qms, r-and-d, risk, sales-invoicing, service-billing, small-team, strategy, support.

| Funkcja | Flaga | Domyślnie | ADR |
| :--- | :--- | :--- | :--- |
| Eksport paczek KSeF (cykliczny, 07:00-18:30 Warszawa, zapis idempotentny) | `KSEF_EXPORT_ENABLED=1` | wyłączone | [ADR-0017](docs/adr/0017-ksef-export-scheduler.md) |
| Import ERP (potok z retry, limitami i dedupem) | `ERP_IMPORT_ENABLED` | wyłączone | [ADR-0018](docs/adr/0018-erp-import-pipeline.md) |
| Telefonia SIP/SMS (draft/live, HMAC, DLR, metryki) | `ACOS_TELEPHONY_MODE=live` plus `ACOS_TELEPHONY_ALLOWED_HOSTS` | `draft` | [ADR-0019](docs/adr/0019-telephony-modes-hmac-metrics.md) |
| Silnik DAG procesów (sagi, retry, timeouty, kompensacje; tylko draft) | `ACOS_WORKFLOW_ENABLED=1` | wyłączone | [ADR-0023](docs/adr/0023-kolejnosc-dzialow-i-tryb-draft-fal-47-53.md) |
| Preset "AI do wsparcia szefa" i kreator obsady (tylko rekomendacje, nic nie włącza samo) | `SMALL_TEAM_ENABLED=1` | wyłączone | [ADR-0027](docs/adr/0027-preset-ai-wsparcie-szefa.md) |

Przełączniki w panelu `/ustawienia` (API `PUT /api/settings/features/:key`, tylko admin, z audytem, migracja 0599): `alert_email`, `auto_accreditation`, `offsite_backup` (na razie informacyjny). Wszystkie domyślnie wyłączone. Pełna lista zmiennych: [zmienne-srodowiskowe](docs/operator/zmienne-srodowiskowe.md), checklista: [checklista-integracji](docs/operator/checklista-integracji.md).

### Model danych

- Migracje w `packages/db/migrations` (do `0599_feature_settings.sql`), tylko do przodu, z sumami kontrolnymi: zmiana zastosowanego pliku kończy się błędem, więc dodaje się nowe pliki.
- Ważne tabele: `audit_log` (łańcuch hashy), `agent_manifests`, `agent_accreditations`, `kill_switch_cosign`, `feature_settings`. Klasa ryzyka agenta to `agents.risk_class` (`low`, `medium`, `critical`).
- Wektory (pgvector) obsługują warstwę wiedzy (Knowledge Layer).

### Bezpieczeństwo od strony technicznej

- **Role bazy:** `acos_app` (login aplikacji, członek `app_rw`) i `app_worker` (osobny sekret); migracje wykonuje osobne konto admina ([db-roles](docs/runbooks/db-roles.md)).
- **RLS:** nieużywane. Izolację zapewniają role, GRANT-y i logika aplikacji. RLS to otwarta rekomendacja, nie istniejąca funkcja.
- **CSP** bez `unsafe-inline`; test axe bez naruszeń WCAG 2.1/2.2 AA.
- **Audyt:** łańcuch hashy, rola aplikacji bez UPDATE/DELETE, głowa łańcucha kotwiczona poza Postgresem (lokalny magazyn WORM, opcjonalnie OpenTimestamps; [audit-anchor](docs/runbooks/audit-anchor.md), [ADR-0009](docs/adr/0009-audit-anchor-store.md)).
- **Kryptografia:** crypto-shredding przez zniszczenie klucza osoby ([ADR-0003](docs/adr/0003-crypto-shredding.md)); KEK zarządzany przez sops i age.
- **Uwierzytelnianie:** role viewer, approver, admin, compliance; WebAuthn w kanale ChatOps ([ADR-0010](docs/adr/0010-chatops-channel.md)).
- **E-podpis:** wyłącznie człowiek ([ADR-0014](docs/adr/0014-podpis-elektroniczny.md)); próba agenta kończy się `FORBIDDEN` i zdarzeniem `document.sign_denied`.
- **Kill switch:** `POST /admin/kill-switch`, zakres globalny, agent lub konektor; dla klasy `critical` współpodpis drugiej osoby (kod jednorazowy 1 h), alert `KillSwitchEngagedLong` po 4 h ([kill-switch](docs/runbooks/kill-switch.md)).
- **Sieć:** ACL NATS ([nats-acl](docs/runbooks/nats-acl.md)), certyfikaty (`infra/ops/rotate-certs.sh`).

### Szybka instalacja

Jedna komenda, kreator zadaje kilka krótkich pytań, sprawdza wymagania i uruchamia instalację. Niczego nie wysyła na zewnątrz.

```bash
bash infra/install/install-wizard.sh
```

Tryb próbny bez zmian: `--dry-run`. Szczegóły: [instrukcja kreatora](docs/operator/instalator-kreator.md).

### Uruchomienie

Instalacja: `infra/install/install.sh` (ręcznie `infra/bootstrap/bootstrap.sh`). Instancja działa na loginie `acos_app`, instaluje timery kopii i restore-drill (`INSTALL_TIMERS`), opcjonalnie eksportuje KEK (`KEK_RECIPIENTS`), tworzy pierwszego administratora (`ADMIN_LOGIN`), a z `MONITORING=on` uruchamia monitoring ([observability](docs/runbooks/observability.md)). Wzorce konfiguracji: `infra/install/instance.env.example`, `infra/compose/app.env.example`.

### Testy

| Polecenie | Zakres |
| :--- | :--- |
| `pnpm test:unit` | testy jednostkowe (vitest) |
| `pnpm test:int` | testy integracyjne |
| `pnpm test:e2e` | testy end-to-end |
| `pnpm test:ops` | testy skryptów operacyjnych (`infra/ops/test`) |
| `pnpm lint`, `pnpm typecheck` | statyczna kontrola kodu |
| `pnpm schemas:check`, `pnpm golden:matrix:check` | spójność schematów i macierzy wzorcowej |
| `pnpm adversarial:*` | scenariusze adwersaryjne |

### Deploy, kopie i rollback

- Aktualizacja: `infra/install/update.sh <git-ref>` ([update](docs/runbooks/update.md)): kopia przed zmianą, przełączenie na ref, build, migracje. Przy błędzie skrypt wraca do poprzedniego commita i startuje stare obrazy. Jeśli migracja zmieniła schemat przed błędem, dane odtwarza się z kopii. Test: `bash infra/install/test/update-rollback.sh`.
- Kopie szyfrowane age, opcjonalny podpisany manifest sum; cele RPO 24 h i RTO 4 h; test odtwarzania przy skonfigurowanym kluczu ([backup-restore](docs/runbooks/backup-restore.md), [disaster-recovery](docs/runbooks/disaster-recovery.md)).
- Skrypty operacyjne domyślnie nie startują w godzinach 19:00-06:55 (`night-guard.sh`, kod wyjścia 75 = pauza).

### API i MCP

REST w `apps/core` (Fastify), kontrakty w `packages/contracts`. `apps/mcp-server` (`acos-mcp`) udostępnia m.in. narzędzia `tasks_list`, `knowledge_query`, `domain_list_modules`, `domain_query`. Output Engine: adaptery, webhooki, klienci MCP i integracje SaaS.

### Konektory IN/OUT

Status wszystkich konektorów: **zbudowany wg dokumentacji, niezweryfikowany na żywo**. Klienty i testy kontraktowe oparto na przykładach z oficjalnej dokumentacji dostawców; nic nie wysłano do realnych usług. Każdy konektor jest domyślnie wyłączony (włącza go wyłącznie flaga `=1`), działa w trybie szkicu, a wykonanie wymaga bramki i odwołania do decyzji człowieka. Szczegóły: [docs/connectors/README.md](docs/connectors/README.md), [macierz procesów](docs/connectors/MACIERZ-PROCESOW.md).

| Konektor | Kierunek | Flaga | Procesy |
|---|---|---|---|
| [bank-draft](docs/connectors/bank-draft.md) | OUT | `ACOS_BANK_DRAFT_ENABLED` | p2p, payroll-monthly |
| [bank-exec](docs/connectors/bank-exec.md) | OUT | `ACOS_BANK_EXEC_ENABLED` | p2p, payroll-monthly |
| [bank-statements](docs/connectors/bank-statements.md) | IN | `ACOS_BANK_STATEMENTS_ENABLED` | order-to-cash, collections, accounting-close |
| [calendar](docs/connectors/calendar.md) | IN/OUT | `ACOS_CALENDAR_ENABLED` | investor-relations |
| [carrier-dhl-ups](docs/connectors/carrier-dhl-ups.md) | OUT | `ACOS_CARRIER_DHLUPS_ENABLED` | logistics-fulfilment |
| [carrier-dpd-gls](docs/connectors/carrier-dpd-gls.md) | OUT | `ACOS_CARRIER_DPDGLS_ENABLED` | logistics-fulfilment |
| [carrier-inpost](docs/connectors/carrier-inpost.md) | OUT | `ACOS_CARRIER_INPOST_ENABLED` | logistics-fulfilment |
| [crm-saas](docs/connectors/crm-saas.md) | IN/OUT | `ACOS_CRM_SAAS_ENABLED` | sales-lead, crm-data-hygiene, support-ticket, itsm-change |
| [edeklaracje](docs/connectors/edeklaracje.md) | OUT | `ACOS_EDEKLARACJE_ENABLED` | authority-filing |
| [erp-extra](docs/connectors/erp-extra.md) | OUT | `ACOS_ERP_EXTRA_ENABLED` | order-to-cash, service-billing-invoice-draft |
| [erp-read](docs/connectors/erp-read.md) | IN | `ACOS_ERP_READ_ENABLED` | order-to-cash, collections, accounting-close, p2p |
| [esign](docs/connectors/esign.md) | OUT | `ACOS_ESIGN_ENABLED` | legal-contract, board-resolution, hr-recruitment |
| [gus](docs/connectors/gus.md) | IN | `ACOS_GUS_ENABLED` | company-profile, sales-lead, p2p |
| [helpdesk-saas](docs/connectors/helpdesk-saas.md) | IN/OUT | `ACOS_HELPDESK_SAAS_ENABLED` | support-ticket, itsm-change, sales-lead, crm-data-hygiene |
| [imap-in](docs/connectors/imap-in.md) | IN | `ACOS_IMAP_IN_ENABLED` | p2p, sales-lead, support-ticket |
| [jpk](docs/connectors/jpk.md) | OUT | `ACOS_JPK_ENABLED` | authority-filing |
| [ksef-write](docs/connectors/ksef-write.md) | OUT | `ACOS_KSEF_WRITE_ENABLED` | order-to-cash |
| [messengers](docs/connectors/messengers.md) | OUT | `ACOS_MESSENGERS_ENABLED` | order-to-cash, collections |
| [payments-pl](docs/connectors/payments-pl.md) | OUT | `ACOS_PAYMENTS_PL_ENABLED` | order-to-cash, collections |
| [payments-stripe](docs/connectors/payments-stripe.md) | OUT | `ACOS_PAYMENTS_STRIPE_ENABLED` | order-to-cash, collections |
| [publish](docs/connectors/publish.md) | OUT | `ACOS_PUBLISH_ENABLED` | marketing-campaign, press-release, knowledge-publish, policies-publish |
| [registries](docs/connectors/registries.md) | IN/OUT | `ACOS_REGISTRIES_ENABLED` | company-profile |
| [shop-market](docs/connectors/shop-market.md) | IN/OUT | `ACOS_SHOP_MARKET_ENABLED` | order-to-cash, logistics-fulfilment |
| [shop-oss](docs/connectors/shop-oss.md) | IN/OUT | `ACOS_SHOP_OSS_ENABLED` | order-to-cash, logistics-fulfilment |
| [sms-gateway](docs/connectors/sms-gateway.md) | OUT | `ACOS_SMS_GATEWAY_ENABLED` | order-to-cash, collections |
| [storage-ext](docs/connectors/storage-ext.md) | IN/OUT | `ACOS_STORAGE_EXT_ENABLED` | legal-contract, board-resolution, hr-recruitment, knowledge-publish |
| [vies](docs/connectors/vies.md) | IN | `ACOS_VIES_ENABLED` | p2p, order-to-cash, company-profile |
| [whitelist](docs/connectors/whitelist.md) | IN | `ACOS_WHITELIST_ENABLED` | p2p, collections, company-profile |
| [zus](docs/connectors/zus.md) | IN | `ACOS_ZUS_ENABLED` | payroll-monthly, authority-filing |

Odbiór webhooków przychodzących włącza `ACOS_WEBHOOKS_IN_ENABLED=1` ([webhooks-in](docs/connectors/webhooks-in.md)).

### Roadmapa

- [x] Konfigurowalne polityki akceptacji (kategoria akcji x agent x próg x tryb, presety Pełna swoboda, Zrównoważony, Ostrożny): zaimplementowane, flaga `approval_policies` domyślnie wyłączona na istniejących instancjach do końca dogfoodingu ([ADR-0025](docs/adr/0025-polityki-akceptacji.md), specyfikacja).
- [ ] Dogfooding na realnych danych (dziennik M5) i weryfikacja wartości biznesowej.
- [ ] Weryfikacja KSeF na żywo (dziś nagrania syntetyczne).
- [ ] Wynik zewnętrznego audytu bezpieczeństwa i ewentualne poprawki ([docs/security](docs/security)).
- [ ] Decyzja o RLS w bazie.
- [ ] Własne widoki dla serwerów sygnałów i What Interrupts the Loop (dziś tylko backend Knowledge Layer).
- [ ] Kolejne fale modułów działowych (plany).

Architektura: ADR-0001..0024 ([indeks](docs/adr/README.md)). Łańcuch migracji sięga 0599 (luki w numeracji: [migrations-numbering](docs/runbooks/migrations-numbering.md)).

## ❓ FAQ

**Czy AI podpisuje dokumenty albo wysyła przelewy?**
Podpis elektroniczny wykonuje wyłącznie człowiek, zawsze. Dziś agent przygotowuje szkic przelewu czy maila, a Ty go zatwierdzasz. W politykach akceptacji sam wybierasz, co może iść automatem (po włączeniu flagi `approval_policies`, domyślnie wyłączonej na istniejących instancjach).

**Co, jeśli agent zrobi coś niepokojącego?**
Wstrzymasz go jednym przyciskiem albo użyjesz Stop dla całego systemu. Agenci przestają brać nowe zadania i tworzyć szkice.

**Czy system jest gotowy do produkcji?**
Jeszcze nie. To implementacja w falach. Nie ma weryfikacji na prawdziwej firmie, wartość biznesowa nie jest potwierdzona, a zewnętrzny audyt nie ma wyniku. Możesz obejrzeć demo i ocenić podejście.

**Co jest domyślnie wyłączone?**
Opcjonalne integracje, moduły działowe, automatyczna akredytacja i alerty e-mail. Na istniejących instancjach wszystko działa domyślnie w trybie draft; wybór trybu automatycznego per kategoria akcji jest za flagą `approval_policies`.

**Czy dane na zrzutach są prawdziwe?**
Nie. To fikcyjna firma Medium Company, a portrety agentów są syntetyczne i oznaczone jako AI.

**Co z danymi osobowymi?**
Są szyfrowane obowiązkowo, każda osoba ma osobny klucz, a przed modelem są maskowane. Usunięcie danych osoby niszczy jej klucz.

**Czy zastępuje ludzi?**
Nie. AI niesie wolumen pracy, a człowiek ustala zasady, odpowiada za osąd i sam wybiera, co chce zatwierdzać.

**Czy muszę mieć wiedzę techniczną, żeby z tego korzystać?**
Do codziennej pracy nie: pulpit, skrzynka decyzji i biuro są dla właściciela i kierowników. Instalacja i konfiguracja to zadanie dla osoby technicznej.

## 📄 Licencja

![licencja](https://img.shields.io/badge/licencja-PolyForm%20Noncommercial%201.0.0-blue) ![trial](https://img.shields.io/badge/trial%20firmowy-6%20miesi%C4%99cy-2E7D32)

- **Za darmo, bez limitu czasu:** użycie niekomercyjne (osobiste, naukowe, edukacyjne, organizacje non-profit i publiczne) wg [PolyForm Noncommercial 1.0.0](LICENSE).
- **Firmy:** bezpłatny okres próbny 6 miesięcy od pierwszego uruchomienia, do oceny w firmie (użycie wewnętrzne, bez odsprzedaży).
- **Po okresie próbnym:** potrzebna licencja komercyjna. Zasady i kontakt: [COMMERCIAL.md](COMMERCIAL.md), formularz na [piotr.cenkier.pl](https://piotr.cenkier.pl).

*To nie jest porada prawna; teksty wymagają weryfikacji prawnika.*

## 📞 Kolejny krok

- <!-- FILM-YT-CTA:START -->🎬 [Obejrzyj film](https://youtu.be/_n0QjtwskdQ) (8:42).<!-- FILM-YT-CTA:END -->
- 🌐 Poznaj produkt na stronie: **[piotr.cenkier.pl/aplikacje/ai-company-os](https://piotr.cenkier.pl/aplikacje/ai-company-os)**.
- ✉️ Chcesz porozmawiać o wdrożeniu albo pilotażu na własnych danych? Napisz przez formularz kontaktowy na [piotr.cenkier.pl](https://piotr.cenkier.pl).

## 📚 Dokumentacja

| Dla kogo | Polski | English |
| :--- | :--- | :--- |
| Osoby nietechniczne | [PL dla nietechnicznych](docs/opis/PL-dla-nietechnicznych.md) | [EN for non-technical](docs/opis/EN-for-non-technical.md) |
| Inżynierowie | [PL technicznie](docs/opis/PL-technicznie.md) | [EN technical](docs/opis/EN-technical.md) |

Indeks zrzutów ekranu: [docs/marketing/screens/INDEX.md](docs/marketing/screens/INDEX.md). Decyzje architektoniczne: [docs/adr/README.md](docs/adr/README.md). Runbooki: `docs/runbooks/`.

---
