#!/usr/bin/env bash
# Wysylka kopii off-site (rclone), z szyfrowaniem age. Wybiera najnowsza kopie z BACKUP_DIR (lub DUMP_DATE).
# Zmienne (wymagane): BACKUP_DIR, OFFSITE_REMOTE (np. s3acos:bucket/acos albo sftp:/sciezka; remote zdefiniowany w rclone),
#   AGE_RECIPIENT lub AGE_RECIPIENT_DB/_BLOBS (klucz PUBLICZNY age; dump jest szyfrowany przed wyslaniem).
# Bloby (P1-E): gdy w BACKUP_DIR jest blobs-$D (lustro + manifest + rejestr), jedzie szyfrowane age archiwum blobs-$D.tar.age + sumy + manifesty.
#   REQUIRE_BLOBS=1: brak blobs-$D w kopii lokalnej = blad (kod 3). Bloby sa szyfrowane kopertowo, a archiwum dodatkowo age.
# Opcjonalne: OFFSITE_RETENTION_DAYS (domyslnie 90), RCLONE_BIN (domyslnie rclone), DUMP_DATE.
# Poswiadczenia off-site WYLACZNIE poza repo: ~/.config/rclone/rclone.conf albo zmienne RCLONE_CONFIG_<REMOTE>_* (np. z EnvironmentFile).
# Kody: 0 OK, 2 konfiguracja, 3 brak kopii do wyslania, 4 weryfikacja po wyslaniu nie powiodla sie, 75 cisza nocna.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"

"$HERE/night-guard.sh" || exit $?

# shellcheck source=lib-backup-keys.sh
. "$HERE/lib-backup-keys.sh"
[ -n "$(recipient_for db)" ] || { echo "backup-offsite: brak AGE_RECIPIENT (lub AGE_RECIPIENT_DB)" >&2; exit 2; }
for v in BACKUP_DIR OFFSITE_REMOTE; do
  if [ -z "${!v:-}" ]; then
    echo "backup-offsite: brak wymaganej zmiennej $v" >&2
    exit 2
  fi
done
RCLONE="${RCLONE_BIN:-rclone}"
command -v "$RCLONE" >/dev/null || { echo "backup-offsite: brak polecenia $RCLONE" >&2; exit 2; }
command -v age >/dev/null || { echo "backup-offsite: brak polecenia age" >&2; exit 2; }
RETENTION="${OFFSITE_RETENTION_DAYS:-90}"
case "$RETENTION" in '' | *[!0-9]*) echo "backup-offsite: OFFSITE_RETENTION_DAYS musi byc liczba dni" >&2; exit 2 ;; esac

if [ -n "${DUMP_DATE:-}" ]; then
  D="$DUMP_DATE"
else
  latest=$(find "$BACKUP_DIR" -maxdepth 1 -name 'db-*.dump' 2>/dev/null | sort | tail -1 || true)
  [ -n "$latest" ] || { echo "backup-offsite: brak db-*.dump w $BACKUP_DIR (najpierw backup.sh)" >&2; exit 3; }
  D=$(basename "$latest" .dump); D=${D#db-}
fi
for f in "db-$D.dump" "db-$D.dump.sha256" "keys-$D.tar.age" "keys-$D.tar.age.sha256" "counts-$D.tsv"; do
  [ -s "$BACKUP_DIR/$f" ] || { echo "backup-offsite: brak pliku $f w $BACKUP_DIR" >&2; exit 3; }
done

HAVE_BLOBS=0
# Pusty manifest sum jest poprawny tylko przy pustym rejestrze blobs (pusty magazyn); niepusty rejestr z pustym manifestem = blad.
if [ -d "$BACKUP_DIR/blobs-$D" ] && [ -f "$BACKUP_DIR/blobs-$D.sha256" ] && [ -f "$BACKUP_DIR/blobs-$D.tsv" ] && { [ -s "$BACKUP_DIR/blobs-$D.sha256" ] || [ ! -s "$BACKUP_DIR/blobs-$D.tsv" ]; }; then
  HAVE_BLOBS=1
elif [ "${REQUIRE_BLOBS:-0}" = 1 ]; then
  echo "backup-offsite: REQUIRE_BLOBS=1, ale w $BACKUP_DIR brak blobs-$D (lustro, manifest, rejestr)" >&2
  exit 3
fi

umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Dump szyfrowany age przed wyslaniem (tylko szyfrogram opuszcza host). Suma jawnego dumpu jedzie obok, do weryfikacji po odszyfrowaniu.
age -r "$(recipient_for db)" -o "$tmp/db-$D.dump.age" "$BACKUP_DIR/db-$D.dump"
( cd "$tmp" && sha256sum "db-$D.dump.age" > "db-$D.dump.age.sha256" )

if [ "$HAVE_BLOBS" = 1 ]; then
  tar -C "$BACKUP_DIR" -cf - "blobs-$D" | age -r "$(recipient_for blobs)" -o "$tmp/blobs-$D.tar.age"
  ( cd "$tmp" && sha256sum "blobs-$D.tar.age" > "blobs-$D.tar.age.sha256" )
fi

up() { "$RCLONE" copyto "$1" "$OFFSITE_REMOTE/$2"; }
up "$tmp/db-$D.dump.age" "db-$D.dump.age"
up "$tmp/db-$D.dump.age.sha256" "db-$D.dump.age.sha256"
up "$BACKUP_DIR/db-$D.dump.sha256" "db-$D.dump.sha256"
up "$BACKUP_DIR/keys-$D.tar.age" "keys-$D.tar.age"
up "$BACKUP_DIR/keys-$D.tar.age.sha256" "keys-$D.tar.age.sha256"
up "$BACKUP_DIR/counts-$D.tsv" "counts-$D.tsv"
if [ "$HAVE_BLOBS" = 1 ]; then
  up "$tmp/blobs-$D.tar.age" "blobs-$D.tar.age"
  up "$tmp/blobs-$D.tar.age.sha256" "blobs-$D.tar.age.sha256"
  up "$BACKUP_DIR/blobs-$D.sha256" "blobs-$D.sha256"
  up "$BACKUP_DIR/blobs-$D.tsv" "blobs-$D.tsv"
fi
[ -s "$BACKUP_DIR/MANIFEST-$D.sha256" ] && up "$BACKUP_DIR/MANIFEST-$D.sha256" "MANIFEST-$D.sha256"
[ -s "$BACKUP_DIR/MANIFEST-$D.sha256.sig" ] && up "$BACKUP_DIR/MANIFEST-$D.sha256.sig" "MANIFEST-$D.sha256.sig"
[ -s "$BACKUP_DIR/acl-$D.tsv" ] && up "$BACKUP_DIR/acl-$D.tsv" "acl-$D.tsv"
[ -s "$BACKUP_DIR/shred-log.tsv" ] && up "$BACKUP_DIR/shred-log.tsv" "shred-log.tsv"

# Weryfikacja: pliki musza byc widoczne zdalnie z tym samym rozmiarem co lokalne szyfrogramy.
listing=$("$RCLONE" lsf "$OFFSITE_REMOTE")
verify_files=("db-$D.dump.age" "keys-$D.tar.age")
[ "$HAVE_BLOBS" = 1 ] && verify_files+=("blobs-$D.tar.age")
for f in "${verify_files[@]}"; do
  grep -qx "$f" <<< "$listing" || { echo "backup-offsite: po wyslaniu brak $f w $OFFSITE_REMOTE" >&2; exit 4; }
done

# Retencja zdalna: db/keys/counts/acl/blobs starsze niz OFFSITE_RETENTION_DAYS. shred-log.tsv nigdy nie jest usuwany (ADR-0003).
"$RCLONE" delete "$OFFSITE_REMOTE" --min-age "${RETENTION}d" \
  --include 'db-*' --include 'keys-*' --include 'counts-*' --include 'acl-*' --include 'blobs-*' --include 'MANIFEST-*'

echo "backup-offsite: OK ($D) -> $OFFSITE_REMOTE"
