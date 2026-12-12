#!/usr/bin/env bash
# Wspolne funkcje kopii: osobne tozsamosci age (keys, db, blobs) i podpis manifestu (ed25519, openssl).
# Do `source`. Zgodnosc wsteczna: bez AGE_RECIPIENT_<X> / AGE_IDENTITY_<X> uzywane sa AGE_RECIPIENT / AGE_IDENTITY.
# Podpis: BACKUP_SIGN_KEY (prywatny, tylko host kopii) -> MANIFEST-$D.sha256.sig; BACKUP_SIGN_PUB (publiczny) weryfikuje przy odtwarzaniu.

# recipient_for keys|db|blobs : klucz publiczny age dla artefaktu
recipient_for() {
  local up v
  up="$(printf '%s' "$1" | tr '[:lower:]' '[:upper:]')"
  v="AGE_RECIPIENT_$up"
  printf '%s' "${!v:-${AGE_RECIPIENT:-}}"
}

# identity_for keys|db|blobs : plik tozsamosci (prywatnej) age dla artefaktu
identity_for() {
  local up v
  up="$(printf '%s' "$1" | tr '[:lower:]' '[:upper:]')"
  v="AGE_IDENTITY_$up"
  printf '%s' "${!v:-${AGE_IDENTITY:-}}"
}

# manifest_write DIR D plik... : sumy SHA-256 plikow z DIR do MANIFEST-D.sha256 (+ .sig gdy ustawiony BACKUP_SIGN_KEY)
manifest_write() {
  local dir="$1" d="$2"; shift 2
  ( cd "$dir" && sha256sum "$@" > "MANIFEST-$d.sha256" )
  if [ -n "${BACKUP_SIGN_KEY:-}" ]; then
    [ -s "$BACKUP_SIGN_KEY" ] || { echo "backup: BACKUP_SIGN_KEY ustawiony, ale brak pliku $BACKUP_SIGN_KEY" >&2; return 2; }
    openssl pkeyutl -sign -rawin -inkey "$BACKUP_SIGN_KEY" -in "$dir/MANIFEST-$d.sha256" -out "$dir/MANIFEST-$d.sha256.sig" \
      || { echo "backup: podpisanie manifestu nie powiodlo sie" >&2; return 2; }
  fi
}

# manifest_verify DIR D : gdy ustawiony BACKUP_SIGN_PUB wymaga poprawnego podpisu i zgodnych sum. Kod 9 przy niezgodnosci.
manifest_verify() {
  local dir="$1" d="$2"
  [ -n "${BACKUP_SIGN_PUB:-}" ] || return 0
  [ -s "$dir/MANIFEST-$d.sha256" ] && [ -s "$dir/MANIFEST-$d.sha256.sig" ] \
    || { echo "restore: brak MANIFEST-$d.sha256(.sig), a BACKUP_SIGN_PUB wymaga podpisu" >&2; return 9; }
  openssl pkeyutl -verify -rawin -pubin -inkey "$BACKUP_SIGN_PUB" -in "$dir/MANIFEST-$d.sha256" -sigfile "$dir/MANIFEST-$d.sha256.sig" >/dev/null 2>&1 \
    || { echo "restore: podpis manifestu MANIFEST-$d.sha256 niezgodny (kopia podmieniona lub zly klucz)" >&2; return 9; }
  ( cd "$dir" && sha256sum -c --quiet "MANIFEST-$d.sha256" >/dev/null 2>&1 ) \
    || { echo "restore: sumy z podpisanego manifestu nie zgadzaja sie z plikami" >&2; return 9; }
}
