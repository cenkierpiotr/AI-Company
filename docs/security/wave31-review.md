# Przegląd bezpieczeństwa fali 31 (H-04)

## pnpm audit
`pnpm audit` zwraca "No known vulnerabilities found". Brak poprawek zależności, brak zmian łamiących.

## stream-json i minio
- W `package.json` ani w `pnpm-lock.yaml` nie ma już ani `minio`, ani `stream-json`. Pakiet `minio` zastąpiono `@aws-sdk/client-s3` w F-06 (adapter `packages/storage/src/minio-adapter.ts`), więc ograniczenie "stream-json < 3.6" z DECISIONS.md (2.12.2026 07:32) jest nieaktualne: nie ma od czego go przypinać.
- Staging używa SeaweedFS (runbook staging-dell.md), a adapter S3 jest zgodny. Nazwy `MINIO_*` i usługa `minio` zostają jako kompatybilne z S3; to tylko nazwy, nie zależność.

## Porównania w stałym czasie (przegląd apps/core)
Wszystkie weryfikacje używają `timingSafeEqual` po sprawdzeniu długości i formatu hex: `auth/authenticate.ts`, `auth/password.ts`, `mcp/auth.ts`, `compliance/consent-gate.ts` (token unsubscribe), `identity-photo/signature.ts`, `channels/telephony/security.ts`. Bez uwag.

## Replay
- Telefonia: podpis obejmuje `timestamp.body`, tolerancja 300 s. Replay w oknie jest możliwy; skutki ogranicza idempotencja po stronie konsumenta.
- Webhook zdjęć Omniusa: od I-04 podpis obejmuje `timestamp.body` (okno 300 s), stary format akceptowany do czasu ustawienia flagi `ACOS_OMNIUS_WEBHOOK_REQUIRE_TIMESTAMP=1` (zob. `docs/integrations/omnius-webhook-signature.md`). Maszyna stanów `complete/fail` przechodzi tylko ze stanu `requested`, test `security-h04.test.ts` potwierdza odporność na replay.

## Limity body
Fastify miał domyślny limit 1 MiB bez jawnej deklaracji. `buildApp` ustawia teraz jawnie `DEFAULT_BODY_LIMIT` (1 MiB, opcja `bodyLimit`); trasy podpisu PDF mają własny, większy limit. Test sprawdza odpowiedź 413.

## Sekrety w logach
Przegląd wywołań `logger.*` i handlera błędów: brak interpolacji sekretów, tokenów, nagłówków ani body; handler błędów zwraca generyczny Actionable Error (F-04).
