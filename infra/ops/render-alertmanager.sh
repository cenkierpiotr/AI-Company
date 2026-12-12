#!/usr/bin/env bash
# Renderuje alertmanager.yml. Odbiorca e-mail zalezy od przelacznika alert_email (feature_settings, domyslnie OFF).
# Uzycie: [PSQL_CMD="docker exec acos-prod-postgres-1 psql -U acos -d acos -Atc"] render-alertmanager.sh WYJSCIE
#   PSQL_CMD ustawione: stan i konfiguracja (address, smtp_host) z tabeli feature_settings. Blad zapytania = blad skryptu (stary plik zostaje).
#   PSQL_CMD puste: tryb reczny: wlaczone tylko przy ALERT_EMAIL_ENABLED=1 (wymaga ALERT_EMAIL, opcjonalnie SMTP_HOST).
#   OFF albo brak wiersza: konfiguracja z odbiorca "null" (bez e-mail; alerty widoczne w UI Prometheusa i Alertmanagera).
set -euo pipefail
out="${1:?podaj plik wyjsciowy}"
src="$(cd "$(dirname "$0")/../prometheus" && pwd)/alertmanager.yml.tmpl"

enabled=0
address=""
smtp_host=""
if [ -n "${PSQL_CMD:-}" ]; then
  # shellcheck disable=SC2086
  row="$($PSQL_CMD "SELECT enabled::text || '|' || COALESCE(config->>'address', '') || '|' || COALESCE(config->>'smtp_host', '') FROM feature_settings WHERE key = 'alert_email'")"
  if [ -n "$row" ]; then
    IFS='|' read -r en address smtp_host <<<"$row"
    [ "$en" = "true" ] && enabled=1
  fi
else
  if [ "${ALERT_EMAIL_ENABLED:-0}" = "1" ]; then
    enabled=1
    address="${ALERT_EMAIL:-}"
    smtp_host="${SMTP_HOST:-}"
  fi
fi
smtp_host="${smtp_host:-smtp.gmail.com:587}"

if [ "$enabled" = "1" ]; then
  [ -n "$address" ] || { echo "render-alertmanager: alert_email wlaczone, ale brak adresu" >&2; exit 2; }
  # Wartosci trafiaja do sed i YAML: tylko bezpieczne znaki.
  printf '%s' "$address" | grep -Eq '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' || { echo "render-alertmanager: niepoprawny adres" >&2; exit 2; }
  printf '%s' "$smtp_host" | grep -Eq '^[A-Za-z0-9.-]+(:[0-9]{1,5})?$' || { echo "render-alertmanager: niepoprawny smtp_host" >&2; exit 2; }
  sed -e "s|__ALERT_EMAIL__|${address}|g" -e "s|__SMTP_HOST__|${smtp_host}|g" "$src" > "$out.tmp"
else
  cat > "$out.tmp" <<'YAML'
# alert_email OFF (feature_settings): bez odbiorcy e-mail. Wlacz w panelu Ustawienia i wyrenderuj ponownie.
route:
  receiver: "null"
receivers:
  - name: "null"
YAML
fi
chmod 600 "$out.tmp"; mv "$out.tmp" "$out"
