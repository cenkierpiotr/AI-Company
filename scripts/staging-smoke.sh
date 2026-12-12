#!/usr/bin/env bash
# R-18: smoke stagingu: health, migracje, jedna sciezka e2e (uwierzytelnienie wymuszone). Bez zapisow.
set -euo pipefail
export TZ=Europe/Warsaw
BASE="${STAGING_URL:-http://127.0.0.1:${STAGING_APP_PORT:-13000}}"
PG="${STAGING_PG_CONTAINER:-acos-staging-postgres}"
fail() { echo "FAIL: $*" >&2; exit 1; }

echo "[1/3] health"
body="$(curl -fsS --max-time 10 "$BASE/healthz")" || fail "healthz niedostepny"
echo "$body" | grep -q '"status":"ok"' || fail "healthz: $body"

echo "[2/3] migracje"
n="$(docker exec "$PG" sh -c 'psql -U "${POSTGRES_USER:-acos}" -d "${POSTGRES_DB:-acos}" -tAc "SELECT count(*) FROM schema_migrations"')"
[ "${n:-0}" -gt 0 ] || fail "schema_migrations puste"
echo "migracji: $n"

echo "[3/3] e2e: trasa admin bez tokenu musi zwrocic 401 (rdzen, auth i routing zywe)"
code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "$BASE/api/v1/compliance/systems")"
[ "$code" = "401" ] || fail "oczekiwano 401, jest $code"
echo "OK: staging smoke zaliczony"
