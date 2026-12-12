#!/usr/bin/env bash
# Smoke T10: stawia profil core, czeka na zdrowie 4 kontenerów, sprawdza GET /healthz.
# Wymaga: docker compose, jq, curl; plików sekretów wskazanych w .env.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE="${ENV_FILE:-.env}"
DC=(docker compose -f docker-compose.yml --env-file "$ENV_FILE" --profile core)
cleanup() { [ "${KEEP:-0}" = 1 ] || "${DC[@]}" down -v; }
trap cleanup EXIT

"${DC[@]}" up -d --build --wait --wait-timeout 180
n=$("${DC[@]}" ps --format json | jq -s 'length')
[ "$n" -eq 4 ] || { echo "oczekiwano 4 kontenerów, jest $n"; exit 1; }
"${DC[@]}" ps --format json | jq -s -e 'all(.[]; .Health=="healthy")' >/dev/null
port=$(grep -E '^APP_PORT=' "$ENV_FILE" | cut -d= -f2 || true)
curl -fsS "http://127.0.0.1:${port:-3000}/healthz" | jq -e '.status=="ok"' >/dev/null
echo "compose-smoke: OK"
