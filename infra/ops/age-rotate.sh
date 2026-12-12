#!/usr/bin/env bash
# Rotacja/inicjalizacja tozsamosci kopii: trzy osobne klucze age (keys, db, blobs) + para ed25519 do podpisu manifestu.
# Uzycie: age-rotate.sh SECRETS_DIR   (np. /srv/acos/prod/secrets). Nie nadpisuje istniejacych nowych kluczy (idempotentne).
# Stary klucz SECRETS_DIR/age.key (jesli jest) zostaje: dopisany do plikow age.id.<x>, aby starsze kopie nadal sie odszyfrowywaly.
# Wynik: SECRETS_DIR/backup-keys.env.new z samymi kluczami PUBLICZNYMI i sciezkami (do wklejenia w backup.env); prywatnych nie wypisuje.
# Kopie prywatnych kluczy (age.key.*, age.id.*, backup-sign.key) trzymaj POZA hostem. Po rotacji wykonaj backup + restore-drill.
set -euo pipefail
S="${1:?uzycie: age-rotate.sh SECRETS_DIR}"
command -v age-keygen >/dev/null && command -v openssl >/dev/null || { echo "age-rotate: wymagane age-keygen i openssl" >&2; exit 2; }
[ -d "$S" ] || { echo "age-rotate: brak katalogu $S" >&2; exit 2; }
umask 077

for x in keys db blobs; do
  [ -s "$S/age.key.$x" ] || age-keygen -o "$S/age.key.$x" >/dev/null 2>&1
  age-keygen -y "$S/age.key.$x" > "$S/age.pub.$x"
  # Plik tozsamosci do odtwarzania: nowy klucz + (opcjonalnie) stary, by czytac kopie sprzed rotacji.
  { cat "$S/age.key.$x"; [ -s "$S/age.key" ] && cat "$S/age.key"; } > "$S/age.id.$x"
done
[ -s "$S/backup-sign.key" ] || openssl genpkey -algorithm ed25519 -out "$S/backup-sign.key" 2>/dev/null
openssl pkey -in "$S/backup-sign.key" -pubout -out "$S/backup-sign.pub"

{
  echo "# Wygenerowane przez age-rotate.sh (deterministycznie, idempotentne). Wklej do backup.env (stare AGE_RECIPIENT/AGE_IDENTITY mozna usunac po drillu)."
  for x in keys db blobs; do
    up="$(printf '%s' "$x" | tr '[:lower:]' '[:upper:]')"
    echo "AGE_RECIPIENT_$up=$(cat "$S/age.pub.$x")"
    echo "AGE_IDENTITY_$up=$S/age.id.$x"
  done
  echo "BACKUP_SIGN_KEY=$S/backup-sign.key"
  echo "BACKUP_SIGN_PUB=$S/backup-sign.pub"
} > "$S/backup-keys.env.new"
echo "age-rotate: OK. Konfiguracja: $S/backup-keys.env.new. Zrob kopie age.key.*, age.id.*, backup-sign.key POZA hostem, potem backup + restore-drill."
