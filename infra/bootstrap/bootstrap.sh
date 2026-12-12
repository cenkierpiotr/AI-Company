#!/usr/bin/env bash
# Ręczny bootstrap pojedynczej instancji ACOS (zalecane: infra/install/install.sh, który sam generuje sekrety). Brak endpointu provisioningu (decyzja W3).
# Kroki: sekrety -> Compose -> migracje -> streamy NATS -> Brand Kit (M0: stuby).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
COMPOSE=(docker compose -f "$ROOT/infra/compose/docker-compose.yml" --env-file "$ROOT/infra/compose/.env" --profile core)

[ -f "$ROOT/infra/compose/.env" ] || { echo "Brak infra/compose/.env (skopiuj .env.example)"; exit 1; }
grep -qE "^ACOS_PHONE_LOOKUP_KEY=.+" "$ROOT/infra/compose/.env" || { echo "ACOS_PHONE_LOOKUP_KEY jest pusty (ustaw: openssl rand -hex 32)"; exit 1; }
for v in POSTGRES_PASSWORD_FILE NATS_CORE_PASSWORD_FILE NATS_WORKER_PASSWORD_FILE AGENT_SERVICE_TOKEN_FILE AGE_KEY_FILE; do
  f=$(grep -E "^$v=" "$ROOT/infra/compose/.env" | cut -d= -f2-)
  [ -n "$f" ] && [ -s "$f" ] || { echo "$v nie wskazuje niepustego pliku"; exit 1; }
done

# Kolejnosc jak w install.sh: baza i NATS, migracje + rola aplikacyjna (serwis migrate), strumienie NATS, dopiero core.
# Wymaga w .env: ACOS_DB_APP_USER i ACOS_DB_APP_PASSWORD_FILE (core nie dostaje sekretu superusera).
ADMIN=(docker compose -f "$ROOT/infra/compose/docker-compose.yml" --env-file "$ROOT/infra/compose/.env" --profile admin)
"${COMPOSE[@]}" up -d --build --wait --wait-timeout 180 postgres nats
"${ADMIN[@]}" run --rm -T migrate
echo "bootstrap: migracje zastosowane"
"${ADMIN[@]}" run --rm -T migrate provision-app-role
PROJECT=$("${COMPOSE[@]}" config --format json | jq -r .name)
NATS_BOX_NETWORK="${PROJECT}_internal" NATS_URL="nats://nats:4222" NATS_USER=core NATS_PASSWORD_FILE="$(grep -E '^NATS_CORE_PASSWORD_FILE=' "$ROOT/infra/compose/.env" | cut -d= -f2-)" "$ROOT/infra/nats/apply-streams.sh"
echo "bootstrap: strumienie NATS zastosowane"
"${COMPOSE[@]}" up -d --build --wait --wait-timeout 180
# TODO: Brand Kit z Blueprintu.
echo "bootstrap: Brand Kit pominięty (Blueprint)"
echo "bootstrap: OK"
