# ADR-0007: Silnik reguł autonomii

- Status: przyjęty; zastąpiony częściowo przez [ADR-0025](0025-polityki-akceptacji.md) (2026-12-10)
- Data: 2026-11-30

> Adnotacja (ADR-0025): oś L1-L4 zostaje jako sufit możliwości agenta (`manifest.max_autonomy`). To, czy człowiek akceptuje daną akcję, rozstrzygają polityki akceptacji jako dane w runtime (tryby `auto`, `auto_notify`, `require_approval`), ustawiane przez człowieka z rolą admin. Zapis, że zmiana reguł to zawsze zmiana kodu, dotyczy odtąd wyłącznie osi autonomii, nie polityk akceptacji. Twarde bezpieczniki (kill switch, brak samoawansu, audyt) bez zmian.

## Kontekst

Model autonomii L1-L4 (decyzje użytkownika, review K4 i W6) wymaga reguł: kto i kiedy może podnieść poziom, co się dzieje po incydencie, jak łączyć limit manifestu z polityką instancji. Rozważane opcje: Cedar, OPA, reguły jako dane i funkcja czysta w TypeScript.

## Decyzja

Reguły autonomii to dane (tabela `policies`) oraz funkcja czysta w TypeScript: `effective = min(manifest.max_autonomy, polityka instancji, polityka agenta)`. Cedar i OPA nie wchodzą w M1.

- Brak manifestu albo brak wiersza polityki oznacza L1. Aktywny kill-switch wymusza L1 (a sam kill-switch ma pierwszeństwo w policy-engine).
- Jedyna ścieżka podniesienia `effective_autonomy` to `apps/core/src/policy/admin-set.ts` (rola `admin`, wymagany `reason`); L3 i L4 dodatkowo wymagają zielonego statusu CI skilla. Jedyna druga ścieżka zapisu to `degrade.ts` i działa wyłącznie w dół.
- Test statyczny (`no-auto-promotion.test.ts`) przeszukuje kod pod kątem zapisów do `effective_autonomy` poza tymi dwoma plikami.
- Każda zmiana trafia do audytu (powód jako HMAC w `payload`, nie w `meta`).
- Wartość `manifest.max_autonomy` dostarcza interfejs `ManifestSource`; implementację podpina rejestr skilli (M1-T06).

## Uzasadnienie

Reguły to porządek częściowy L1-L4 i krótka lista typów intencji. Nie potrzeba języka polityk ani dodatkowego procesu: mniejsza powierzchnia ataku i pełne testy tabelowe.

## Rewizja

Cedar rozważamy ponownie, gdy reguły zależne od atrybutów przekroczą ok. 30 albo pojawi się wielu administratorów (M6).

## Konsekwencje

- Zmiana reguł osi autonomii to zmiana kodu i testów. Polityki akceptacji są konfiguracją w runtime (ADR-0025).
- Silnik policy-engine z M0 (`resolveEffectiveAutonomy`, tylko L1) zostaje do czasu podpięcia `resolveAutonomy` w kolejnym zadaniu.
