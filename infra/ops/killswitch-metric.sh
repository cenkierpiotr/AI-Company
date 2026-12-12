#!/usr/bin/env bash
# Metryka wieku najstarszego aktywnego kill switcha (zadania zatrzymane zostaja queued, bez DLQ).
# Zapis do textfile collectora: KILLSWITCH_METRICS_FILE. Zrodlo: kill_switches.released_at IS NULL.
# Uzycie: PSQL_CMD="docker exec acos-prod-postgres-1 psql -U acos -d acos -Atc" KILLSWITCH_METRICS_FILE=/path.prom killswitch-metric.sh
set -euo pipefail
: "${KILLSWITCH_METRICS_FILE:?brak KILLSWITCH_METRICS_FILE}"
: "${PSQL_CMD:?brak PSQL_CMD}"
# Guard nocny nie jest potrzebny: skrypt tylko czyta jedno zapytanie (bez ciezkiego procesu).
q="SELECT COALESCE(EXTRACT(EPOCH FROM (now() - min(engaged_at)))::bigint, 0), count(*) FROM kill_switches WHERE released_at IS NULL"
IFS='|' read -r age cnt <<<"$($PSQL_CMD "$q")"
mkdir -p "$(dirname "$KILLSWITCH_METRICS_FILE")"
printf '# TYPE acos_killswitch_engaged_age_seconds gauge\nacos_killswitch_engaged_age_seconds %s\n# TYPE acos_killswitch_engaged_count gauge\nacos_killswitch_engaged_count %s\n' "$age" "$cnt" > "$KILLSWITCH_METRICS_FILE.tmp"
chmod 644 "$KILLSWITCH_METRICS_FILE.tmp"
mv "$KILLSWITCH_METRICS_FILE.tmp" "$KILLSWITCH_METRICS_FILE"
