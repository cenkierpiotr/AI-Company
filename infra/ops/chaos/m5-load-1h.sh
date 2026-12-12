#!/usr/bin/env bash
# Pkt 8: obciążenie syntetyczne M5 przez 1 h, wynik do docs/reports/. Pętla wokół scripts/reports/m5-synthetic-run.ts
# (próbka co M5_INTERVAL s, domyślnie 60). Okno 06:55-19:00, start nie później niż 17:55 (1 h musi się zmieścić). Wymaga pnpm build i psql.
# Zmienne: M5_DATABASE_URL (lub DATABASE_URL), M5_DURATION (s, domyślnie 3600), M5_INTERVAL.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OPS="$(dirname "$HERE")"
ROOT="$(cd "$OPS/../.." && pwd)"
DUR="${M5_DURATION:-3600}"; INT="${M5_INTERVAL:-60}"
hm=$(TZ=Europe/Warsaw date +%H%M)
if [ $((10#$hm)) -lt 655 ] || [ $((10#$hm)) -ge 1900 ]; then echo "m5-load: poza oknem 06:55-19:00, $hm" >&2; exit 75; fi
end_ok=$(TZ=Europe/Warsaw date -d "+${DUR} seconds" +%H%M)
if [ $((10#$end_ok)) -ge 1900 ] || [ $((10#$end_ok)) -lt $((10#$hm)) ]; then echo "m5-load: przebieg ${DUR}s nie zmieści się przed 19:00" >&2; exit 75; fi
"$OPS/night-guard.sh" || exit $?
[ -n "${M5_DATABASE_URL:-${DATABASE_URL:-}}" ] || { echo 'ustaw M5_DATABASE_URL lub DATABASE_URL' >&2; exit 2; }
command -v flock >/dev/null || { echo 'brak flock' >&2; exit 2; }
exec 9>/tmp/acos-m5-load.lock
flock -n 9 || { echo 'm5-load już działa' >&2; exit 1; }
[ -f "$ROOT/apps/core/dist/metrics/m5-synthetic.js" ] || { echo 'brak buildu: uruchom pnpm build' >&2; exit 2; }

stamp=$(TZ=Europe/Warsaw date +%F-%H%M)
out="$ROOT/docs/reports/m5-load-1h-$stamp.md"
tmpd=$(mktemp -d); trap 'rm -rf "$tmpd"' EXIT
n=0; go=0; nogo=0; pend=0; fails=0
start=$(date +%s); deadline=$((start + DUR))
while [ "$(date +%s)" -lt "$deadline" ]; do
  hm=$(TZ=Europe/Warsaw date +%H%M)
  if [ $((10#$hm)) -ge 1900 ]; then echo 'm5-load: guard godzinowy, przerwanie (kod 75)' >&2; exit 75; fi
  t0=$(date +%s.%N)
  ( cd "$ROOT" && node --experimental-strip-types scripts/reports/m5-synthetic-run.ts --json "$tmpd/s.json" >"$tmpd/s.md" 2>"$tmpd/s.err" ); r=$?
  t1=$(date +%s.%N)
  n=$((n + 1))
  lat=$(awk -v a="$t0" -v b="$t1" 'BEGIN{printf "%.3f", b-a}')
  echo "$lat" >> "$tmpd/lat.txt"
  case "$r" in 0) go=$((go + 1));; 1) nogo=$((nogo + 1));; 3) pend=$((pend + 1));; *) fails=$((fails + 1)); head -c 300 "$tmpd/s.err" >&2;; esac
  sleep "$INT"
done
p95=$(sort -n "$tmpd/lat.txt" | awk '{a[NR]=$1} END{i=int(NR*0.95); if(i<1)i=1; print a[i]}')
max=$(sort -n "$tmpd/lat.txt" | tail -1)
verdict=ZALICZONY; [ "$fails" -gt 0 ] && verdict=NIEZALICZONY
{
  echo "# Obciążenie syntetyczne M5, 1 h ($stamp)"
  echo
  echo "Wynik: **$verdict** (SYNTETYCZNY). Czas: ${DUR}s, próbka co ${INT}s."
  echo
  echo "| Miernik | Wartość |"; echo "|---|---|"
  echo "| Przebiegi | $n |"
  echo "| Werdykt GO / NO_GO / PENDING | $go / $nogo / $pend |"
  echo "| Błędy wykonania (kod inny niż 0, 1, 3) | $fails |"
  echo "| Czas przebiegu p95 / max (s) | $p95 / $max |"
  echo
  echo "Progi z T09 oceniane są w raporcie pojedynczego przebiegu m5-synthetic-run.ts; tu liczy się stabilność i czas."
  echo
  echo "## Ostatni raport przebiegu"; echo; cat "$tmpd/s.md" 2>/dev/null
} > "$out"
echo "raport: $out"
[ "$fails" -eq 0 ]
