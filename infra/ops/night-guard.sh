#!/usr/bin/env bash
# Guard ciszy nocnej dla operacji ACOS na serwerze testowym: odmowa startu w oknie 19:00-06:55.
# Kody wyjścia: 0 = wolno, 75 = cisza nocna (nie startuj, spróbuj po 06:55), 2 = błąd konfiguracji.
# Czas ZAWSZE liczony w Europe/Warsaw, niezależnie od TZ procesu/kontenera (cron nie dziedziczy TZ).
# Użycie: infra/ops/night-guard.sh && właściwa_operacja
set -u

NIGHT_START="${NIGHT_START:-1900}" # HHMM, początek ciszy (włącznie)
NIGHT_END="${NIGHT_END:-0655}"     # HHMM, koniec ciszy (wyłącznie)

# NIGHT_GUARD_NOW_EPOCH służy wyłącznie testom (wstrzyknięcie chwili); nie ma flagi obejścia.
if [ -n "${NIGHT_GUARD_NOW_EPOCH:-}" ]; then
  case "$NIGHT_GUARD_NOW_EPOCH" in
    *[!0-9]*)
      echo "night-guard: NIGHT_GUARD_NOW_EPOCH musi być liczbą (epoch), jest: $NIGHT_GUARD_NOW_EPOCH" >&2
      exit 2
      ;;
  esac
  hm=$(TZ=Europe/Warsaw date -d "@$NIGHT_GUARD_NOW_EPOCH" +%H%M)
else
  hm=$(TZ=Europe/Warsaw date +%H%M)
fi

case "$hm$NIGHT_START$NIGHT_END" in
  *[!0-9]*) echo "night-guard: niepoprawny format godziny (oczekiwano HHMM)" >&2; exit 2 ;;
esac

now=$((10#$hm))
start=$((10#$NIGHT_START))
end=$((10#$NIGHT_END))

if [ "$start" -gt "$end" ]; then
  # okno przechodzi przez północ
  if [ "$now" -ge "$start" ] || [ "$now" -lt "$end" ]; then quiet=1; else quiet=0; fi
else
  if [ "$now" -ge "$start" ] && [ "$now" -lt "$end" ]; then quiet=1; else quiet=0; fi
fi

if [ "$quiet" -eq 1 ]; then
  echo "night-guard: cisza nocna ($NIGHT_START-$NIGHT_END, Europe/Warsaw), teraz $hm. Uruchom po $NIGHT_END." >&2
  exit 75
fi
exit 0
