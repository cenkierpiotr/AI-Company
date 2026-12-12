#!/usr/bin/env bash
# Test backup.sh z atrapami pg_dump/psql (bez Dockera ani Postgresa). Realny age.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
BACKUP="$HERE/../backup.sh"
# shellcheck source=infra/ops/test/lib.sh
. "$HERE/lib.sh"
fail=0
bad() { echo "BŁĄD: $*" >&2; fail=1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
setup_stubs "$tmp"
make_age_key "$tmp"
mkdir -p "$tmp/out"
printf '{"kek-1":"c2VrcmV0LXRlc3Rvd3k="}\n' > "$tmp/keys.json"
export PATH="$tmp/bin:$PATH"
D=$(TZ=Europe/Warsaw date -d "@$NIGHT_GUARD_NOW_EPOCH" +%F)

# shellcheck disable=SC2120
run() { DATABASE_URL='postgres://stub' BACKUP_DIR="$tmp/out" KEYS_FILE="$tmp/keys.json" AGE_RECIPIENT="$(cat "$tmp/age.pub")" bash "$BACKUP" "$@"; }

run "$@" >"$tmp/log" 2>&1 || { bad "backup.sh zakończył się błędem: $(cat "$tmp/log")"; }
for f in "db-$D.dump" "db-$D.dump.sha256" "keys-$D.tar.age" "keys-$D.tar.age.sha256" "counts-$D.tsv" shred-log.tsv; do
  [ -s "$tmp/out/$f" ] || bad "brak pliku $f"
done
( cd "$tmp/out" && sha256sum -c "db-$D.dump.sha256" >/dev/null 2>&1 ) || bad 'suma kontrolna dump nie zgadza się'
( cd "$tmp/out" && sha256sum -c "keys-$D.tar.age.sha256" >/dev/null 2>&1 ) || bad 'suma kontrolna kluczy nie zgadza się'

# Archiwum kluczy musi się odszyfrować kluczem prywatnym i zawierać plik kluczy.
age -d -i "$tmp/age.key" "$tmp/out/keys-$D.tar.age" 2>/dev/null | tar -tf - 2>/dev/null | grep -q 'keys.json' || bad 'archiwum kluczy nie odszyfrowuje się lub nie zawiera keys.json'
# Jawny KEK nie może leżeć w katalogu kopii.
grep -rq 'c2VrcmV0LXRlc3Rvd3k=' "$tmp/out" && bad 'jawny KEK w katalogu kopii'

# shred-log.tsv jest skumulowany i idempotentny (drugie uruchomienie nie dubluje).
n1=$(wc -l < "$tmp/out/shred-log.tsv")
run "$@" >/dev/null 2>&1
n2=$(wc -l < "$tmp/out/shred-log.tsv")
[ "$n1" -eq "$n2" ] || bad "shred-log.tsv dubluje wpisy ($n1 -> $n2)"

# Brak wymaganych zmiennych: czytelny błąd, kod 2.
DATABASE_URL='' BACKUP_DIR="$tmp/out" KEYS_FILE="$tmp/keys.json" AGE_RECIPIENT=x bash "$BACKUP" >"$tmp/log" 2>&1
[ $? -eq 2 ] || bad 'brak DATABASE_URL powinien dać kod 2'
grep -q 'DATABASE_URL' "$tmp/log" || bad 'komunikat nie wymienia DATABASE_URL'

# Brak pliku kluczy: czytelny błąd, nic nie zostaje jako "udana" kopia.
rm -f "$tmp/out"/*
DATABASE_URL=x BACKUP_DIR="$tmp/out" KEYS_FILE="$tmp/nie-ma.json" AGE_RECIPIENT="$(cat "$tmp/age.pub")" bash "$BACKUP" >"$tmp/log" 2>&1
[ $? -eq 3 ] || bad 'brak pliku kluczy powinien dać kod 3'
[ ! -e "$tmp/out/db-$D.dump" ] || bad 'po błędzie kluczy nie powinno zostać db-*.dump'

# Retencja: stare archiwa kluczy (> RETENTION_DAYS) są usuwane, świeże zostają.
touch -d '60 days ago' "$tmp/out/keys-2026-01-01.tar.age" "$tmp/out/keys-2026-01-01.tar.age.sha256"
run "$@" >/dev/null 2>&1
[ ! -e "$tmp/out/keys-2026-01-01.tar.age" ] || bad 'stare archiwum kluczy nie zostało usunięte przez retencję'
[ -e "$tmp/out/keys-$D.tar.age" ] || bad 'świeże archiwum kluczy usunięte przez pomyłkę'

# Bloby (M5-T01): z MINIO_ALIAS powstaje lustro bucketu, manifest sum i rejestr blobs; bez niego nic z blobów.
rm -rf "$tmp/out"/*
run "$@" >/dev/null 2>&1
[ ! -e "$tmp/out/blobs-$D" ] || bad 'bez MINIO_ALIAS nie powinno być lustra blobów'
MINIO_ALIAS=acos/acos-blobs run >"$tmp/log" 2>&1 || bad "backup z MINIO_ALIAS zakończył się błędem: $(cat "$tmp/log")"
[ -f "$tmp/out/blobs-$D/docs/a.pdf" ] || bad 'brak lustra obiektu docs/a.pdf'
[ -s "$tmp/out/blobs-$D.sha256" ] || bad 'brak manifestu sum blobów'
[ -s "$tmp/out/blobs-$D.tsv" ] || bad 'brak rejestru blobs z bazy'
( cd "$tmp/out/blobs-$D" && sha256sum -c --quiet "$tmp/out/blobs-$D.sha256" >/dev/null 2>&1 ) || bad 'manifest sum blobów nie zgadza się z lustrem'

# P1-C: bloby przez kontener w sieci projektu (bez mc na hoscie); REQUIRE_BLOBS bez zadnej drogi = kod 2.
rm -rf "$tmp/out"/*
cat > "$tmp/bin/docker" <<'STUB'
#!/usr/bin/env bash
# atrapa: `docker run ... -v HOST:/out IMG s3 sync ...` tworzy obiekt docs/b.pdf w HOST
for ((i=1;i<=$#;i++)); do [ "${!i}" = -v ] && { j=$((i+1)); host="${!j%%:/out}"; }; done
mkdir -p "$host/docs"; printf 'y' > "$host/docs/b.pdf"
STUB
chmod +x "$tmp/bin/docker"
printf 'ak' > "$tmp/ak"; printf 'sk' > "$tmp/sk"
BLOBS_DOCKER_NETWORK=acos-x_storage BLOBS_S3_ENDPOINT=http://minio:9000 BLOBS_BUCKET=acos-docs BLOBS_ACCESS_KEY_FILE="$tmp/ak" BLOBS_SECRET_KEY_FILE="$tmp/sk" \
  run >"$tmp/log" 2>&1 || bad "backup z BLOBS_DOCKER_NETWORK zakończył się błędem: $(cat "$tmp/log")"
[ -f "$tmp/out/blobs-$D/docs/b.pdf" ] || bad 'brak lustra bloba z kontenera'
( cd "$tmp/out/blobs-$D" && sha256sum -c --quiet "$tmp/out/blobs-$D.sha256" >/dev/null 2>&1 ) || bad 'manifest sum blobów (docker) nie zgadza się'
rm -rf "$tmp/out"/*
REQUIRE_BLOBS=1 run >/dev/null 2>&1
[ $? -eq 2 ] || bad 'REQUIRE_BLOBS=1 bez drogi do blobów powinno dać kod 2'

# Cisza nocna: backup odmawia startu (kod 75).
NIGHT_GUARD_NOW_EPOCH="$(TZ=UTC date -d '2026-12-01 18:30:00' +%s)" run >/dev/null 2>&1
[ $? -eq 75 ] || bad 'backup w ciszy nocnej powinien dać kod 75'

[ "$fail" -eq 0 ] && echo 'backup.test: OK'
exit "$fail"
