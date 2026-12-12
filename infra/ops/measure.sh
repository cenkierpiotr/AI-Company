#!/usr/bin/env bash
# M6-T08: pomiar pojemnosci hosta (liczba instancji Compose, RAM, load). Wypisuje wiersz TSV; z --append dopisuje do capacity.md.
set -euo pipefail
OUT="${CAPACITY_FILE:-docs/runbooks/capacity.md}"
instances=$( (docker compose ls -q 2>/dev/null || true) | wc -l)
read -r total avail < <(awk '/MemTotal/{t=$2}/MemAvailable/{a=$2}END{print t, a}' /proc/meminfo)
used_pct=$(( (total - avail) * 100 / total ))
load=$(cut -d' ' -f1 /proc/loadavg)
row="$(TZ=Europe/Warsaw date +%Y-%m-%dT%H:%M)\t${instances}\t${used_pct}\t${load}"
printf '%b\n' "$row"
if [ "${1:-}" = "--append" ]; then
  [ -f "$OUT" ] || printf '# Pojemnosc hosta\n\ndata\tinstancje\tram_proc\tload1\n' > "$OUT"
  printf '%b\n' "$row" >> "$OUT"
fi
