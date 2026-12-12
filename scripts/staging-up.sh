#!/usr/bin/env bash
# R-18: start stagingu na serwerze testowym. Cisza nocna 19:00-06:55 Europe/Warsaw, nice, kontrola load, flock.
set -euo pipefail
export TZ=Europe/Warsaw
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env.staging}"
MAX_LOAD="${STAGING_MAX_LOAD:-4.0}"
[ -f "$ENV_FILE" ] || { echo "Brak $ENV_FILE (skopiuj .env.staging.example)" >&2; exit 2; }

hm=$((10#$(date +%H) * 60 + 10#$(date +%M)))
if [ "$hm" -ge $((19 * 60)) ] || [ "$hm" -lt $((6 * 60 + 55)) ]; then
  echo "Cisza nocna 19:00-06:55 (Europe/Warsaw): nie startuje." >&2
  exit 75
fi
load="$(cut -d' ' -f1 /proc/loadavg)"
if awk -v l="$load" -v m="$MAX_LOAD" 'BEGIN{exit !(l>m)}'; then
  echo "Load $load > $MAX_LOAD: nie startuje." >&2
  exit 76
fi
exec 9>"${STAGING_LOCK:-/tmp/acos-staging-up.lock}"
flock -n 9 || { echo "Inny staging-up juz dziala." >&2; exit 77; }

DC=(docker compose -p acos-staging --env-file "$ENV_FILE"
  -f "$ROOT/infra/compose/docker-compose.yml" -f "$ROOT/infra/compose/docker-compose.staging.yml"
  --profile core)
# Magazyn S3 na stagingu to SeaweedFS (usluga `minio`, profil docs). STAGING_WITH_MINIO=0 pomija go (blob w pamieci).
if [ "${STAGING_WITH_MINIO:-1}" = 1 ]; then DC+=(--profile docs); fi
"${DC[@]}" config -q
nice -n 15 "${DC[@]}" up -d --build --wait --wait-timeout 180
echo "Staging wstal. Dalej: scripts/staging-smoke.sh"
