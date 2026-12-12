#!/usr/bin/env bash
# Cwiczenie odtwarzania (restore-drill): pobiera NAJNOWSZA kopie z off-site, odszyfrowuje dump i uruchamia restore-test.sh
# na swiezym kontenerze Postgres (liczności, ACL, shred_log, lancuch audytu, RTO). Dowodzi, ze kopia off-site jest odtwarzalna.
# Zmienne (wymagane): OFFSITE_REMOTE (albo BACKUP_DIR dla cwiczenia na kopii lokalnej), AGE_IDENTITY (klucz PRYWATNY age).
# Opcjonalne: DUMP_DATE, RESTORE_REPORT, DRILL_METRICS_FILE (metryka textfile: acos_restore_drill_last_success_timestamp_seconds),
#   RCLONE_BIN, RESTORE_TEST_BIN (domyslnie restore-test.sh obok), RTO_SECONDS, PG_IMAGE, REQUIRE_BLOBS=1 (wymaga blobs-* w kopii, takze off-site, kod 7).
# Kody: 0 OK, 2 konfiguracja, 3 brak kopii, 4 suma kontrolna dumpu po odszyfrowaniu, dalej kody restore-test.sh (5, 6), 75 cisza nocna.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"

"$HERE/night-guard.sh" || exit $?

# shellcheck source=lib-backup-keys.sh
. "$HERE/lib-backup-keys.sh"
[ -n "$(identity_for db)" ] || { echo "restore-drill: brak AGE_IDENTITY (lub AGE_IDENTITY_DB)" >&2; exit 2; }
if [ -z "${OFFSITE_REMOTE:-}" ] && [ -z "${BACKUP_DIR:-}" ]; then
  echo "restore-drill: podaj OFFSITE_REMOTE (cwiczenie z off-site) albo BACKUP_DIR (kopia lokalna)" >&2
  exit 2
fi
RCLONE="${RCLONE_BIN:-rclone}"
RESTORE_TEST="${RESTORE_TEST_BIN:-$HERE/restore-test.sh}"

umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dl="$work/dl"
mkdir -p "$dl"

if [ -n "${OFFSITE_REMOTE:-}" ]; then
  command -v "$RCLONE" >/dev/null || { echo "restore-drill: brak polecenia $RCLONE" >&2; exit 2; }
  if [ -n "${DUMP_DATE:-}" ]; then
    D="$DUMP_DATE"
  else
    latest=$("$RCLONE" lsf "$OFFSITE_REMOTE" | grep -E '^db-.*\.dump\.age$' | sort | tail -1 || true)
    [ -n "$latest" ] || { echo "restore-drill: brak db-*.dump.age w $OFFSITE_REMOTE" >&2; exit 3; }
    D=${latest#db-}; D=${D%.dump.age}
  fi
  for f in "db-$D.dump.age" "db-$D.dump.age.sha256" "db-$D.dump.sha256" "keys-$D.tar.age" "keys-$D.tar.age.sha256" "counts-$D.tsv"; do
    "$RCLONE" copyto "$OFFSITE_REMOTE/$f" "$dl/$f" || { echo "restore-drill: nie mozna pobrac $f z $OFFSITE_REMOTE" >&2; exit 3; }
  done
  # Pliki opcjonalne (starsze kopie nie mialy manifestu ACL).
  "$RCLONE" copyto "$OFFSITE_REMOTE/acl-$D.tsv" "$dl/acl-$D.tsv" 2>/dev/null || true
  "$RCLONE" copyto "$OFFSITE_REMOTE/MANIFEST-$D.sha256" "$dl/MANIFEST-$D.sha256" 2>/dev/null || true
  "$RCLONE" copyto "$OFFSITE_REMOTE/MANIFEST-$D.sha256.sig" "$dl/MANIFEST-$D.sha256.sig" 2>/dev/null || true
  "$RCLONE" copyto "$OFFSITE_REMOTE/shred-log.tsv" "$dl/shred-log.tsv" 2>/dev/null || true
  # Bloby (P1-E): przy REQUIRE_BLOBS=1 archiwum blobs-$D.tar.age jest wymagane; w przeciwnym razie weryfikowane, jesli istnieje w off-site.
  if [ "${REQUIRE_BLOBS:-0}" = 1 ] || "$RCLONE" lsf "$OFFSITE_REMOTE" | grep -qx "blobs-$D.tar.age"; then
    blobs_ok=1
    for f in "blobs-$D.tar.age" "blobs-$D.tar.age.sha256" "blobs-$D.sha256" "blobs-$D.tsv"; do
      "$RCLONE" copyto "$OFFSITE_REMOTE/$f" "$dl/$f" 2>/dev/null || blobs_ok=0
    done
    if [ "$blobs_ok" != 1 ]; then
      if [ "${REQUIRE_BLOBS:-0}" = 1 ]; then
        echo "restore-drill: REQUIRE_BLOBS=1, ale kopia off-site $D nie zawiera kompletu blobs-$D (archiwum, sumy, rejestr)" >&2
        exit 7
      fi
    else
      ( cd "$dl" && sha256sum -c --quiet "blobs-$D.tar.age.sha256" >/dev/null 2>&1 ) \
        || { echo "restore-drill: suma archiwum blobow nie zgadza sie (kopia off-site uszkodzona)" >&2; exit 4; }
      age -d -i "$(identity_for blobs)" -o "$dl/blobs-$D.tar" "$dl/blobs-$D.tar.age" \
        || { echo "restore-drill: nie mozna odszyfrowac archiwum blobow podana tozsamoscia age" >&2; exit 3; }
      tar -C "$dl" -xf "$dl/blobs-$D.tar" || { echo "restore-drill: nie mozna rozpakowac archiwum blobow" >&2; exit 3; }
      rm -f "$dl/blobs-$D.tar" "$dl/blobs-$D.tar.age" "$dl/blobs-$D.tar.age.sha256"
    fi
  fi
  # Szyfrogramy musza zgadzac sie z sumami (uszkodzenie w transporcie/magazynie).
  ( cd "$dl" && sha256sum -c --quiet "db-$D.dump.age.sha256" >/dev/null 2>&1 ) \
    || { echo "restore-drill: suma szyfrogramu dumpu nie zgadza sie (kopia off-site uszkodzona)" >&2; exit 4; }
  age -d -i "$(identity_for db)" -o "$dl/db-$D.dump" "$dl/db-$D.dump.age" \
    || { echo "restore-drill: nie mozna odszyfrowac dumpu podana tozsamoscia age" >&2; exit 3; }
  rm -f "$dl/db-$D.dump.age" "$dl/db-$D.dump.age.sha256"
  ( cd "$dl" && sha256sum -c --quiet "db-$D.dump.sha256" >/dev/null 2>&1 ) \
    || { echo "restore-drill: suma dumpu po odszyfrowaniu nie zgadza sie z db-$D.dump.sha256" >&2; exit 4; }
  src="$dl"
else
  src="$BACKUP_DIR"
  D="${DUMP_DATE:-}"
fi

# P1-C/P1-E: instancja z wbudowanym magazynem (REQUIRE_BLOBS=1) musi miec w kopii (lokalnej albo pobranej z off-site) lustro blobow,
# manifest i rejestr, inaczej cwiczenie dowodzilo by tylko odtwarzalnosci metadanych. restore-test.sh weryfikuje sumy i rejestr blobs.
if [ "${REQUIRE_BLOBS:-0}" = 1 ]; then
  [ -n "${D:-}" ] || D=$(find "$src" -maxdepth 1 -name 'db-*.dump' 2>/dev/null | sort | tail -1 | sed -e 's#.*/db-##' -e 's#\.dump$##')
  if [ ! -d "$src/blobs-$D" ] || [ ! -f "$src/blobs-$D.sha256" ] || [ ! -f "$src/blobs-$D.tsv" ] \
     || { [ ! -s "$src/blobs-$D.sha256" ] && [ -s "$src/blobs-$D.tsv" ]; }; then
    # Pusty manifest jest poprawny tylko przy pustym rejestrze blobs (instancja bez dokumentow); rejestr z wpisami wymaga manifestu.
    echo "restore-drill: REQUIRE_BLOBS=1, ale kopia $D nie zawiera blobs-$D (lustro, manifest, rejestr)" >&2
    exit 7
  fi
fi
export BACKUP_DIR="$src"
export DUMP_DATE="${D:-}"
[ -n "$DUMP_DATE" ] || unset DUMP_DATE
export REQUIRE_AUDIT_VERIFY="${REQUIRE_AUDIT_VERIFY:-1}"
"$RESTORE_TEST"

if [ -n "${DRILL_METRICS_FILE:-}" ]; then
  now_epoch="${NIGHT_GUARD_NOW_EPOCH:-$(date +%s)}"
  printf '# TYPE acos_restore_drill_last_success_timestamp_seconds gauge\nacos_restore_drill_last_success_timestamp_seconds %s\n' "$now_epoch" > "$DRILL_METRICS_FILE.tmp"
  chmod 644 "$DRILL_METRICS_FILE.tmp"
  mv "$DRILL_METRICS_FILE.tmp" "$DRILL_METRICS_FILE"
fi
echo "restore-drill: OK"
