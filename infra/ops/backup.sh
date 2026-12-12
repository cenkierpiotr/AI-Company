#!/usr/bin/env bash
# Kopia zapasowa ACOS (M0-T20): pg_dump -Fc + zaszyfrowane (age) archiwum kluczy KEK + sumy kontrolne.
# Zmienne (wymagane): DATABASE_URL, BACKUP_DIR, KEYS_FILE (plik SecretStore z KEK), AGE_RECIPIENT lub AGE_RECIPIENT_KEYS (klucz PUBLICZNY age; osobne tozsamosci keys/db/blobs: AGE_RECIPIENT_{KEYS,DB,BLOBS}).
# Opcjonalnie BACKUP_SIGN_KEY (ed25519, prywatny): podpisany manifest sum MANIFEST-D.sha256.sig.
# Opcjonalne: MINIO_ALIAS (alias `mc` bucketu blobow, np. acos/acos-blobs; wlacza kopie blobow M5-T01), RETENTION_DAYS (domyślnie 30; dotyczy db-*, keys-*, counts-*). RPO celowo 24 h (cron raz dziennie, w dzień).
# Kody: 0 OK, 2 brak konfiguracji, 3 brak pliku kluczy, 5 blad kopii blobow, 75 cisza nocna.
# Sekrety: do katalogu kopii trafia wyłącznie szyfrogram kluczy; KEK nigdy nie jest logowany.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"

"$HERE/night-guard.sh" || exit $?

# shellcheck source=lib-backup-keys.sh
. "$HERE/lib-backup-keys.sh"
if [ -z "$(recipient_for keys)" ]; then echo "backup: brak AGE_RECIPIENT (lub AGE_RECIPIENT_KEYS)" >&2; exit 2; fi
for v in DATABASE_URL BACKUP_DIR KEYS_FILE; do
  if [ -z "${!v:-}" ]; then
    echo "backup: brak wymaganej zmiennej $v" >&2
    exit 2
  fi
done
if [ ! -s "$KEYS_FILE" ]; then
  echo "backup: brak pliku kluczy KEK ($KEYS_FILE). Bez niego kopia bazy jest nieodczytelna, więc nie tworzę kopii." >&2
  exit 3
fi

RETENTION_DAYS="${RETENTION_DAYS:-30}"
now_epoch="${NIGHT_GUARD_NOW_EPOCH:-$(date +%s)}"
D=$(TZ=Europe/Warsaw date -d "@$now_epoch" +%F)
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
umask 077

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Limit bufora roboczego (P2 v6/v7: bez kontroli rozmiaru sync blobow mogl wypelnic /tmp cale instancje).
MAX_TMP_GB="${MAX_TMP_GB:-40}"
check_tmp_space() {
  local avail_kb
  avail_kb="$(df -Pk "$tmp" | awk 'NR==2 {print $4}')"
  if [ "${BLOBS_MODE:-}" != "" ] && [ "$((avail_kb / 1024 / 1024))" -lt "$MAX_TMP_GB" ]; then
    echo "backup: wolne miejsce w $tmp (${avail_kb} KB) ponizej limitu dla mirroru blobow (${MAX_TMP_GB} GB); ustaw wieksze TMPDIR albo MAX_TMP_GB" >&2
    exit 6
  fi
}

# 1) Dump bazy. ACL (GRANT/REVOKE, ALTER DEFAULT PRIVILEGES) ZACHOWANE (bez --no-acl): model app_rw musi przezyc restore.
# --no-owner zostaje: wlascicielem po odtworzeniu jest rola wykonujaca restore. Role (np. app_rw) musza istniec przed pg_restore.
pg_dump -Fc --no-owner -f "$tmp/db-$D.dump" "$DATABASE_URL"

# 2) Liczności tabel do porównania po odtworzeniu.
psql "$DATABASE_URL" -AtF $'\t' -c "
  SELECT table_name,
         (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint
  FROM information_schema.tables
  WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  ORDER BY 1" > "$tmp/counts-$D.tsv"

# 2b) Manifest uprawnien tabel (relacl) do porownania po odtworzeniu: wykrywa utrate GRANT/REVOKE.
psql "$DATABASE_URL" -AtF $'\t' -c "
  SELECT c.relname, coalesce(c.relacl::text, '')
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r'
  ORDER BY 1" > "$tmp/acl-$D.tsv"

# 3) Skumulowany, append-only eksport shred_log (ADR-0003): nowsza lista zniszczeń niż w starym dumpie.
psql "$DATABASE_URL" -AtF $'\t' -c "SELECT subject_id, key_id, destroyed_at FROM shred_log ORDER BY destroyed_at" > "$tmp/shred-new.tsv"

# 4) Archiwum kluczy szyfrowane age (tylko klucz publiczny; klucz prywatny trzymany offline).
mkdir -p "$tmp/keys"
cp "$KEYS_FILE" "$tmp/keys/$(basename "$KEYS_FILE")"
# P2-3: klucz HMAC refHash (opcjonalny AUDIT_HMAC_KEY_FILE): bez niego skroty w audycie po odtworzeniu nie dadza sie skorelowac.
if [ -n "${AUDIT_HMAC_KEY_FILE:-}" ]; then
  [ -s "$AUDIT_HMAC_KEY_FILE" ] || { echo "backup: AUDIT_HMAC_KEY_FILE ustawiony, ale brak pliku $AUDIT_HMAC_KEY_FILE" >&2; exit 2; }
  cp "$AUDIT_HMAC_KEY_FILE" "$tmp/keys/acos_audit_hmac_key"
fi
tar -C "$tmp" -cf "$tmp/keys-$D.tar" keys
age -r "$(recipient_for keys)" -o "$tmp/keys-$D.tar.age" "$tmp/keys-$D.tar"

# 4b) Bloby (M5-T01): lustro bucketu + manifest sum SHA-256 obiektow (szyfrogramow) i rejestr blobs z bazy.
# Preferowana droga (P1-C): kontener aws-cli w sieci projektu (BLOBS_DOCKER_NETWORK), bez mc na hoscie i bez portow magazynu na hoscie.
# Zmienne: BLOBS_DOCKER_NETWORK, BLOBS_S3_ENDPOINT (http://minio:9000), BLOBS_BUCKET, BLOBS_ACCESS_KEY_FILE, BLOBS_SECRET_KEY_FILE, BLOBS_SYNC_IMAGE (domyslnie tag amazon/aws-cli:2.17.0; dla powtarzalnosci przypnij digest `amazon/aws-cli@sha256:...` w backup.env).
# Starsza droga: MINIO_ALIAS + `mc` na hoscie. REQUIRE_BLOBS=1: brak ktorejkolwiek drogi = blad (instancja z wbudowanym magazynem).
BLOBS_MODE=""
if [ -n "${BLOBS_DOCKER_NETWORK:-}" ]; then BLOBS_MODE=docker; elif [ -n "${MINIO_ALIAS:-}" ]; then BLOBS_MODE=mc; fi
if [ -z "$BLOBS_MODE" ] && [ "${REQUIRE_BLOBS:-0}" = 1 ]; then
  echo "backup: REQUIRE_BLOBS=1, ale brak BLOBS_DOCKER_NETWORK ani MINIO_ALIAS (bloby dokumentow nie bylyby w kopii)" >&2
  exit 2
fi
check_tmp_space
if [ -n "$BLOBS_MODE" ]; then
  mkdir -p "$tmp/blobs-$D"
  if [ "$BLOBS_MODE" = docker ]; then
    command -v "${DOCKER:-docker}" >/dev/null || { echo "backup: BLOBS_DOCKER_NETWORK ustawiony, ale brak polecenia docker" >&2; exit 2; }
    for v in BLOBS_S3_ENDPOINT BLOBS_BUCKET BLOBS_ACCESS_KEY_FILE BLOBS_SECRET_KEY_FILE; do
      [ -n "${!v:-}" ] || { echo "backup: brak zmiennej $v (wymagana z BLOBS_DOCKER_NETWORK)" >&2; exit 2; }
    done
    AWS_ACCESS_KEY_ID="$(cat "$BLOBS_ACCESS_KEY_FILE")" AWS_SECRET_ACCESS_KEY="$(cat "$BLOBS_SECRET_KEY_FILE")" AWS_DEFAULT_REGION=us-east-1 \
      "${DOCKER:-docker}" run --rm --network "$BLOBS_DOCKER_NETWORK" --user "$(id -u):$(id -g)" \
        -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_DEFAULT_REGION -e AWS_EC2_METADATA_DISABLED=true \
        -v "$tmp/blobs-$D:/out" "${BLOBS_SYNC_IMAGE:-amazon/aws-cli:2.17.0}" \
        s3 sync "s3://$BLOBS_BUCKET" /out --endpoint-url "$BLOBS_S3_ENDPOINT" --only-show-errors \
      || { echo "backup: synchronizacja blobow przez kontener nie powiodla sie" >&2; exit 5; }
  else
    command -v mc >/dev/null || { echo "backup: MINIO_ALIAS ustawiony, ale brak polecenia mc" >&2; exit 2; }
    mc mirror --overwrite --quiet "$MINIO_ALIAS" "$tmp/blobs-$D"
  fi
  ( cd "$tmp/blobs-$D" && find . -type f -print0 | sort -z | xargs -0 -r sha256sum ) > "$tmp/blobs-$D.sha256"
  psql "$DATABASE_URL" -AtF $'\t' -c "SELECT key, sha256 FROM blobs ORDER BY key" > "$tmp/blobs-$D.tsv"
  # Weryfikacja rozmiaru/mirroru (P2 v6): liczba obiektow w buforze musi zgadzac sie z rejestrem blobs (i z manifestem sum).
  n_files=$(find "$tmp/blobs-$D" -type f | wc -l)
  n_rows=$(wc -l < "$tmp/blobs-$D.tsv")
  n_sums=$(wc -l < "$tmp/blobs-$D.sha256")
  if [ "$n_files" != "$n_rows" ] || [ "$n_files" != "$n_sums" ]; then
    echo "backup: niezgodnosc mirroru blobow (pliki: $n_files, wiersze blobs: $n_rows, sumy: $n_sums)" >&2
    exit 7
  fi
fi

# Dopiero komplet gotowych plików trafia do BACKUP_DIR (brak "pół-kopii" po błędzie).
for f in "db-$D.dump" "keys-$D.tar.age"; do
  ( cd "$tmp" && sha256sum "$f" > "$f.sha256" )
done
# Podpisany manifest sum (gdy BACKUP_SIGN_KEY): chroni przed podmiana plikow kopii; weryfikuje go restore-test.sh (kod 9).
manifest_write "$tmp" "$D" "db-$D.dump" "keys-$D.tar.age" "counts-$D.tsv" "acl-$D.tsv" || exit 2
mv "$tmp/MANIFEST-$D.sha256" "$BACKUP_DIR/"
[ -f "$tmp/MANIFEST-$D.sha256.sig" ] && mv "$tmp/MANIFEST-$D.sha256.sig" "$BACKUP_DIR/"
mv "$tmp/db-$D.dump" "$tmp/db-$D.dump.sha256" "$tmp/keys-$D.tar.age" "$tmp/keys-$D.tar.age.sha256" "$tmp/counts-$D.tsv" "$BACKUP_DIR/"
mv "$tmp/acl-$D.tsv" "$BACKUP_DIR/"
if [ -n "$BLOBS_MODE" ]; then
  rm -rf "${BACKUP_DIR:?}/blobs-$D"
  mv "$tmp/blobs-$D" "$tmp/blobs-$D.sha256" "$tmp/blobs-$D.tsv" "$BACKUP_DIR/"
fi

touch "$BACKUP_DIR/shred-log.tsv"
cat "$BACKUP_DIR/shred-log.tsv" "$tmp/shred-new.tsv" | sed '/^$/d' | sort -u > "$tmp/shred-merged.tsv"
mv "$tmp/shred-merged.tsv" "$BACKUP_DIR/shred-log.tsv"

# 5) Retencja: usuń stare kopie, w tym archiwa kluczy (ADR-0003: kopie offline kluczy znikają w cyklu retencji).
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'db-*' -o -name 'keys-*' -o -name 'counts-*' -o -name 'acl-*' -o -name 'MANIFEST-*' -o -name 'blobs-*.sha256' -o -name 'blobs-*.tsv' \) -mtime "+$RETENTION_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -type d -name 'blobs-*' -mtime "+$RETENTION_DAYS" -exec rm -rf {} +

# 6) Opcjonalna metryka dla node_exporter (textfile collector): alert BackupStale w infra/prometheus/rules/acos-core.yml.
if [ -n "${BACKUP_METRICS_FILE:-}" ]; then
  mkdir -p "$(dirname "$BACKUP_METRICS_FILE")"
  printf '# TYPE acos_backup_last_success_timestamp_seconds gauge\nacos_backup_last_success_timestamp_seconds %s\n' "$now_epoch" > "$BACKUP_METRICS_FILE.tmp"
  chmod 644 "$BACKUP_METRICS_FILE.tmp"
  mv "$BACKUP_METRICS_FILE.tmp" "$BACKUP_METRICS_FILE"
fi

echo "backup: OK ($D), katalog: $BACKUP_DIR"
