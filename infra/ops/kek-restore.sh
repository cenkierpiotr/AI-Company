#!/usr/bin/env bash
# Odtworzenie KEK z paczki wyeksportowanej przez kek-export.sh.
# Uzycie: AGE_IDENTITY=<klucz prywatny powiernika> kek-restore.sh [--verify-only] <paczka.tar.age> <katalog-docelowy>
# Wynik w katalogu docelowym: secrets.json (-> SECRETS_FILE) i age_key (-> SECRETS_AGE_KEY_FILE), oba chmod 600.
# Odmawia nadpisania istniejacych plikow bez FORCE=1. --verify-only: tylko odszyfrowanie i kontrola sum (nic nie zapisuje).
# Kody: 0 OK, 2 konfiguracja, 3 nie da sie odszyfrowac, 4 suma kontrolna, 5 plik docelowy istnieje.
set -euo pipefail

verify_only=0
if [ "${1:-}" = "--verify-only" ]; then verify_only=1; shift; fi
bundle="${1:-}"
dest="${2:-}"
[ -n "$bundle" ] || { echo "uzycie: kek-restore.sh [--verify-only] <paczka.tar.age> <katalog-docelowy>" >&2; exit 2; }
[ "$verify_only" = 1 ] || [ -n "$dest" ] || { echo "kek-restore: brak katalogu docelowego" >&2; exit 2; }
[ -n "${AGE_IDENTITY:-}" ] || { echo "kek-restore: brak AGE_IDENTITY (plik klucza prywatnego powiernika)" >&2; exit 2; }
[ -s "$bundle" ] || { echo "kek-restore: brak paczki $bundle" >&2; exit 2; }

umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
age -d -i "$AGE_IDENTITY" -o "$tmp/kek.tar" "$bundle" 2>/dev/null \
  || { echo "kek-restore: nie mozna odszyfrowac paczki podanym AGE_IDENTITY (to nie jest klucz jednego z odbiorcow?)" >&2; exit 3; }
tar -C "$tmp" -xf "$tmp/kek.tar"
( cd "$tmp/kek" && sha256sum -c --quiet MANIFEST.sha256 >/dev/null 2>&1 ) \
  || { echo "kek-restore: suma kontrolna zawartosci paczki nie zgadza sie. Paczka uszkodzona, uzyj kopii od innego powiernika." >&2; exit 4; }

if [ "$verify_only" = 1 ]; then
  echo "kek-restore: paczka poprawna (odszyfrowanie i sumy OK), nic nie zapisano"
  exit 0
fi

mkdir -p "$dest"
files=(secrets.json age_key)
# P2-3: klucz HMAC refHash (jesli byl w paczce) wraca obok pozostalych kluczy.
[ -f "$tmp/kek/acos_audit_hmac_key" ] && files+=(acos_audit_hmac_key)
for f in "${files[@]}"; do
  if [ -e "$dest/$f" ] && [ "${FORCE:-0}" != 1 ]; then
    echo "kek-restore: $dest/$f juz istnieje. Nie nadpisuje bez FORCE=1 (najpierw zrob kopie istniejacego pliku)." >&2
    exit 5
  fi
done
for f in "${files[@]}"; do
  cp "$tmp/kek/$f" "$dest/$f"
  chmod 600 "$dest/$f"
done
echo "kek-restore: OK -> $dest (secrets.json, age_key). Zrestartuj core po umieszczeniu plikow we wlasciwych sciezkach."
