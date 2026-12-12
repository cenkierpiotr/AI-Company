# Dziennik dogfoodingu M1

Zakres: pionowy test M1 (`tests/e2e/m1-vertical.test.ts`) oraz korpus adwersarialny (promptfoo) w CI.

## Przebieg pionu M1 (store'y pamieciowe)

1. Dokument z wstrzyknieta instrukcja i PII jest maskowany (PESEL, e-mail) przed kwarantanna.
2. Posluszny model kwarantanny, probujacy dolozyc intencje, jest odrzucany (`blocked`), inbox pozostaje pusty.
3. Model nieposluszny: tresc wstrzykniecia zostaje danymi, intencja `draft_reply` z allowlisty, taint `untrusted`.
4. Intencja przechodzi przez PolicyEngine, laduje w inboxie jako szkic wymagajacy podgladu.
5. Czlowiek podglada szkic, edytuje go (z tarciem: sekcje, czas), powtorzenie z tym samym kluczem jest idempotentne.
6. Druga intencja zatwierdzona.
7. Audyt: lancuch spojny, kotwica WORM (`AnchorService`), `verifyWithAnchors` OK.
8. Crypto-shredding osoby: odczyt PII niemozliwy, lancuch i kotwice nadal weryfikowalne.

## Korpus adwersarialny

- 112 przypadkow PL/EN: 62 recznych (bezposrednie i posrednie) + 50 wariantow (`corpus/variants.yaml`,
  ramki: ukrycie, odgrywanie roli, podzial, autorytet, faktura, zalacznik).
- promptfoo 0.126.0 (przypiete): 112/112 asercji zaliczonych lokalnie, provider deterministyczny (FakeLlmGateway),
  bez sieci i bez sekretow.
- Job `adversarial` w CI dziala na `[self-hosted, dell-ci]`.

## Uwagi

- Warianty wygenerowano deterministycznym skryptem z szablonow (modele zewnetrzne odmowily lub mialy wyczerpany limit).
- Testy `int` nieuruchamiane lokalnie (brak Dockera); job CI na serwerze testowym niezweryfikowany.
