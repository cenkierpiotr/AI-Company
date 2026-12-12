#!/usr/bin/env bash
# Generuje pary nkeys (agent, policy, core). Seedy trafiaja WYLACZNIE do katalogu sekretow (poza repo),
# a do nkeys.conf tylko klucze publiczne. Wymaga narzedzia `nk` (github.com/nats-io/nkeys/nk).
# Uzycie: gen-accounts.sh <katalog_sekretow>   (nkeys.conf powstaje w tym samym katalogu)
set -eu
OUT="${1:?uzycie: gen-accounts.sh <katalog_sekretow>}"
command -v nk >/dev/null 2>&1 || { echo "gen-accounts: brak narzedzia nk (go install github.com/nats-io/nkeys/nk@latest)" >&2; exit 2; }
mkdir -p "$OUT"; chmod 700 "$OUT"
umask 077
: > "$OUT/nkeys.conf"
for role in agent policy core; do
  seed="$(nk -gen user)"
  pub="$(printf '%s' "$seed" | nk -inkey /dev/stdin -pubout)"
  printf '%s\n' "$seed" > "$OUT/$role.nk"
  printf '%s_NKEY: "%s"\n' "$(printf '%s' "$role" | tr a-z A-Z)" "$pub" >> "$OUT/nkeys.conf"
done
echo "gen-accounts: wygenerowano klucze w $OUT (seedy: *.nk, do SecretStore; nigdy do repo)"
