#!/usr/bin/env bash
# Idempotentne zakladanie strumieni JetStream z streams.json (add, a gdy istnieje: edit).
# Wymaga: jq oraz nats CLI albo (tryb NATS_BOX_NETWORK) dockera. Polaczenie z env: NATS_URL oraz NATS_USER + NATS_PASSWORD_FILE
# (konta per usluga, ACL: uzywaj konta core) albo NATS_TOKEN_FILE (wspolny token, nats.conf).
# Tryb nats-box: NATS_BOX_NETWORK=<siec compose> uruchamia kontener natsio/nats-box w tej sieci (bez CLI nats na hoscie).
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
CFG="${STREAMS_FILE:-$DIR/streams.json}"
NATS_URL="${NATS_URL:-nats://127.0.0.1:4222}"
if [ -n "${NATS_BOX_NETWORK:-}" ]; then
  DOCKER="${DOCKER:-docker}"
  tmpd=$(mktemp -d); trap 'rm -rf "$tmpd"' EXIT
  chmod 755 "$tmpd"
  jq -c '.streams[]' "$CFG" | while read -r s; do
    jq -c '. + {discard: "old", num_replicas: 1}' <<<"$s" > "$tmpd/$(jq -r .name <<<"$s").json"
  done
  chmod 644 "$tmpd"/*.json
  if [ -n "${NATS_USER:-}" ]; then
    CRED_MOUNT="${NATS_PASSWORD_FILE:?ustaw NATS_PASSWORD_FILE (z NATS_USER)}:/run/nats_password:ro"
    CRED_MODE=user
  else
    CRED_MOUNT="${NATS_TOKEN_FILE:?ustaw NATS_TOKEN_FILE albo NATS_USER + NATS_PASSWORD_FILE}:/run/nats_token:ro"
    CRED_MODE=token
  fi
  # shellcheck disable=SC2016
  "$DOCKER" run --rm --network "$NATS_BOX_NETWORK" \
    -v "$tmpd:/streams:ro" -v "$CRED_MOUNT" \
    -e NATS_URL="$NATS_URL" -e NATS_USER="${NATS_USER:-}" -e CRED_MODE="$CRED_MODE" "${NATS_BOX_IMAGE:-natsio/nats-box:0.14.5}" sh -c '
      set -e
      # haslo/token tylko w srodowisku procesu nats (NATS_PASSWORD/NATS_TOKEN), nie w linii polecen
      if [ "$CRED_MODE" = user ]; then
        export NATS_PASSWORD="$(tr -d "\n" < /run/nats_password)"
        set -- --server "$NATS_URL" --user "$NATS_USER" --password "$NATS_PASSWORD"
      else
        set -- --server "$NATS_URL" --token "$(tr -d "\n" < /run/nats_token)"
      fi
      for f in /streams/*.json; do
        n=$(basename "$f" .json)
        if nats "$@" stream info "$n" >/dev/null 2>&1; then
          nats "$@" stream edit "$n" --config "$f" --force >/dev/null
          echo "strumien $n: zaktualizowany"
        else
          nats "$@" stream add "$n" --config "$f" >/dev/null
          echo "strumien $n: utworzony"
        fi
      done'
  exit 0
fi
args=(--server "$NATS_URL")
if [ -n "${NATS_USER:-}" ]; then
  args+=(--user "$NATS_USER" --password "$(tr -d '\n' < "${NATS_PASSWORD_FILE:?ustaw NATS_PASSWORD_FILE}")")
elif [ -n "${NATS_TOKEN_FILE:-}" ]; then args+=(--token "$(tr -d '\n' < "$NATS_TOKEN_FILE")"); fi

jq -c '.streams[]' "$CFG" | while read -r s; do
  name=$(jq -r .name <<<"$s")
  # nats stream add/edit --config przyjmuje pelna konfiguracje JSON strumienia.
  cfg=$(jq -c '. + {discard: "old", num_replicas: 1}' <<<"$s")
  tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
  echo "$cfg" > "$tmp"
  if nats "${args[@]}" stream info "$name" >/dev/null 2>&1; then
    nats "${args[@]}" stream edit "$name" --config "$tmp" --force >/dev/null
    echo "strumien $name: zaktualizowany"
  else
    nats "${args[@]}" stream add "$name" --config "$tmp" >/dev/null
    echo "strumien $name: utworzony"
  fi
done
