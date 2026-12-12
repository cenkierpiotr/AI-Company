#!/usr/bin/env bash
# Eksport kopii KEK do przechowania u powiernikow (poza hostem i poza BACKUP_DIR).
# Paczka zawiera: plik SecretStore (KEYS_FILE, zaszyfrowany sops+age) ORAZ klucz prywatny age tego SecretStore (AGE_KEY_FILE):
# sam plik bez klucza prywatnego jest bezuzyteczny, sam klucz bez pliku tez. Paczka jest szyfrowana age na wielu odbiorcow.
# Uzycie: KEK_RECIPIENTS=age1...,age1... KEYS_FILE=... AGE_KEY_FILE=... kek-export.sh <plik-wyjsciowy.tar.age>
# Zmienne: KEK_RECIPIENTS (klucze PUBLICZNE age po przecinku; zalecane >= 2 rozni powiernicy), KEYS_FILE, AGE_KEY_FILE,
#   KEK_ALLOW_SINGLE=1 (swiadomy wyjatek: tylko jeden odbiorca).
# Kody: 0 OK, 2 konfiguracja, 3 brak pliku. Nigdy nie wypisuje zawartosci kluczy.
set -euo pipefail

out="${1:-}"
[ -n "$out" ] || { echo "uzycie: kek-export.sh <plik-wyjsciowy.tar.age>" >&2; exit 2; }
for v in KEK_RECIPIENTS KEYS_FILE AGE_KEY_FILE; do
  [ -n "${!v:-}" ] || { echo "kek-export: brak wymaganej zmiennej $v" >&2; exit 2; }
done
[ -s "$KEYS_FILE" ] || { echo "kek-export: brak pliku $KEYS_FILE" >&2; exit 3; }
[ -s "$AGE_KEY_FILE" ] || { echo "kek-export: brak pliku $AGE_KEY_FILE" >&2; exit 3; }
if [ -e "$out" ]; then
  echo "kek-export: $out juz istnieje, nie nadpisuje" >&2
  exit 2
fi

args=()
n=0
IFS=',' read -r -a recips <<< "$KEK_RECIPIENTS"
for r in "${recips[@]}"; do
  r="${r// /}"
  [ -n "$r" ] || continue
  case "$r" in age1*) ;; *) echo "kek-export: odbiorca musi byc kluczem publicznym age (age1...)" >&2; exit 2 ;; esac
  args+=(-r "$r")
  n=$((n + 1))
done
[ "$n" -ge 1 ] || { echo "kek-export: pusta lista KEK_RECIPIENTS" >&2; exit 2; }
if [ "$n" -lt 2 ] && [ "${KEK_ALLOW_SINGLE:-0}" != 1 ]; then
  echo "kek-export: potrzeba co najmniej 2 odbiorcow (utrata jedynego klucza = utrata KEK). Wyjatek: KEK_ALLOW_SINGLE=1." >&2
  exit 2
fi

umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/kek"
cp "$KEYS_FILE" "$tmp/kek/secrets.json"
cp "$AGE_KEY_FILE" "$tmp/kek/age_key"
files=(secrets.json age_key)
# P2-3: opcjonalny klucz HMAC refHash (AUDIT_HMAC_KEY_FILE) jedzie z paczka KEK.
if [ -n "${AUDIT_HMAC_KEY_FILE:-}" ]; then
  [ -s "$AUDIT_HMAC_KEY_FILE" ] || { echo "kek-export: brak pliku $AUDIT_HMAC_KEY_FILE" >&2; exit 2; }
  cp "$AUDIT_HMAC_KEY_FILE" "$tmp/kek/acos_audit_hmac_key"
  files+=(acos_audit_hmac_key)
fi
( cd "$tmp/kek" && sha256sum "${files[@]}" > MANIFEST.sha256 )
tar -C "$tmp" -cf "$tmp/kek.tar" kek
age "${args[@]}" -o "$out" "$tmp/kek.tar"
chmod 600 "$out"
echo "kek-export: OK -> $out ($n odbiorcow). sha256 paczki: $(sha256sum "$out" | cut -d' ' -f1)"
