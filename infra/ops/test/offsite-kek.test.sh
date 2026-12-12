#!/usr/bin/env bash
# Testy backup-offsite.sh, backup-run.sh, kek-export.sh, kek-restore.sh (atrapa rclone na katalogu lokalnym, realny age).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
OPS="$HERE/.."
# shellcheck source=infra/ops/test/lib.sh
. "$HERE/lib.sh"
fail=0
bad() { echo "BŁĄD: $*" >&2; fail=1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
setup_stubs "$tmp"
make_age_key "$tmp"
# Atrapa rclone: "remote" to katalog lokalny (OFFSITE_REMOTE=<sciezka>).
cat > "$tmp/bin/rclone" <<'STUB'
#!/usr/bin/env bash
cmd="$1"; shift
case "$cmd" in
  copyto) mkdir -p "$(dirname "$2")"; cp "$1" "$2" ;;
  lsf) ls -1 "$1" ;;
  delete) echo "$*" > "$1/.delete-args" ;;
esac
STUB
chmod +x "$tmp/bin/rclone"
export PATH="$tmp/bin:$PATH"
mkdir -p "$tmp/out" "$tmp/remote"
printf '{"kek-1":"c2VrcmV0LXRlc3Rvd3k="}\n' > "$tmp/keys.json"
D=$(TZ=Europe/Warsaw date -d "@$NIGHT_GUARD_NOW_EPOCH" +%F)
recip=$(cat "$tmp/age.pub")

DATABASE_URL=x BACKUP_DIR="$tmp/out" KEYS_FILE="$tmp/keys.json" AGE_RECIPIENT="$recip" bash "$OPS/backup.sh" >/dev/null 2>&1 || bad 'przygotowanie kopii nie powiodło się'
[ -s "$tmp/out/acl-$D.tsv" ] || bad 'backup.sh nie zapisał manifestu ACL'

# 1) Off-site: szyfrogram dumpu trafia zdalnie, jawny dump nie.
BACKUP_DIR="$tmp/out" OFFSITE_REMOTE="$tmp/remote" AGE_RECIPIENT="$recip" bash "$OPS/backup-offsite.sh" >"$tmp/log" 2>&1 || bad "backup-offsite zakończył się błędem: $(cat "$tmp/log")"
for f in "db-$D.dump.age" "db-$D.dump.age.sha256" "keys-$D.tar.age" "counts-$D.tsv" "acl-$D.tsv" shred-log.tsv; do
  [ -s "$tmp/remote/$f" ] || bad "off-site: brak $f"
done
[ ! -e "$tmp/remote/db-$D.dump" ] || bad 'off-site: jawny dump nie może opuścić hosta'
age -d -i "$tmp/age.key" "$tmp/remote/db-$D.dump.age" 2>/dev/null | grep -q 'PGDMP-stub' || bad 'off-site: dump nie odszyfrowuje się kluczem prywatnym'
grep -q -- '--min-age 90d' "$tmp/remote/.delete-args" || bad 'off-site: retencja zdalna nie wywołana z 90d'

# 2) Off-site: brak konfiguracji i ciszy nocnej.
BACKUP_DIR="$tmp/out" OFFSITE_REMOTE="" AGE_RECIPIENT="$recip" bash "$OPS/backup-offsite.sh" >"$tmp/log" 2>&1
[ $? -eq 2 ] || bad 'brak OFFSITE_REMOTE powinien dać kod 2'
BACKUP_DIR="$tmp/empty" OFFSITE_REMOTE="$tmp/remote" AGE_RECIPIENT="$recip" bash "$OPS/backup-offsite.sh" >"$tmp/log" 2>&1
[ $? -eq 3 ] || bad 'brak kopii powinien dać kod 3'
NIGHT_GUARD_NOW_EPOCH="$(TZ=UTC date -d '2026-12-01 18:30:00' +%s)" BACKUP_DIR="$tmp/out" OFFSITE_REMOTE="$tmp/remote" AGE_RECIPIENT="$recip" bash "$OPS/backup-offsite.sh" >/dev/null 2>&1
[ $? -eq 75 ] || bad 'off-site w ciszy nocnej powinien dać kod 75'

# 3) backup-run: wymaga off-site, chyba że świadomy wyjątek; z konfiguracją robi pełny przebieg.
printf 'DATABASE_URL=x\nBACKUP_DIR=%s\nKEYS_FILE=%s\nAGE_RECIPIENT=%s\n' "$tmp/out2" "$tmp/keys.json" "$recip" > "$tmp/backup.env"
ACOS_BACKUP_ENV="$tmp/backup.env" bash "$OPS/backup-run.sh" >"$tmp/log" 2>&1
[ $? -eq 2 ] || bad 'backup-run bez OFFSITE_REMOTE powinien dać kod 2'
grep -q 'OFFSITE_REMOTE' "$tmp/log" || bad 'backup-run: komunikat nie wymienia OFFSITE_REMOTE'
ACOS_ALLOW_NO_OFFSITE=1 ACOS_BACKUP_ENV="$tmp/backup.env" bash "$OPS/backup-run.sh" >"$tmp/log" 2>&1 || bad "backup-run z wyjątkiem nie przeszedł: $(cat "$tmp/log")"
[ -s "$tmp/out2/db-$D.dump" ] || bad 'backup-run nie utworzył kopii'
printf 'OFFSITE_REMOTE=%s\n' "$tmp/remote2" >> "$tmp/backup.env"
ACOS_BACKUP_ENV="$tmp/backup.env" bash "$OPS/backup-run.sh" >"$tmp/log" 2>&1 || bad "backup-run pełny przebieg nie przeszedł: $(cat "$tmp/log")"
[ -s "$tmp/remote2/db-$D.dump.age" ] || bad 'backup-run nie wysłał off-site'

# 4) KEK: round-trip z dwoma odbiorcami, odmowa jednego, odmowa nadpisania.
age-keygen -o "$tmp/age2.key" >/dev/null 2>&1
age-keygen -y "$tmp/age2.key" > "$tmp/age2.pub"
printf 'AGE-SECRET-KEY-STUB-PRYWATNY\n' > "$tmp/secrets-age.key"
r2=$(cat "$tmp/age2.pub")
KEK_RECIPIENTS="$recip,$r2" KEYS_FILE="$tmp/keys.json" AGE_KEY_FILE="$tmp/secrets-age.key" bash "$OPS/kek-export.sh" "$tmp/kek.tar.age" >"$tmp/log" 2>&1 || bad "kek-export błąd: $(cat "$tmp/log")"
grep -q 'AGE-SECRET-KEY' "$tmp/log" && bad 'kek-export wypisał klucz'
grep -q 'c2VrcmV0' "$tmp/kek.tar.age" && bad 'paczka KEK nie jest zaszyfrowana'
KEK_RECIPIENTS="$recip" KEYS_FILE="$tmp/keys.json" AGE_KEY_FILE="$tmp/secrets-age.key" bash "$OPS/kek-export.sh" "$tmp/kek1.tar.age" >/dev/null 2>&1
[ $? -eq 2 ] || bad 'jeden odbiorca powinien dać kod 2'
KEK_RECIPIENTS="$recip,$r2" KEYS_FILE="$tmp/keys.json" AGE_KEY_FILE="$tmp/secrets-age.key" bash "$OPS/kek-export.sh" "$tmp/kek.tar.age" >/dev/null 2>&1
[ $? -eq 2 ] || bad 'kek-export nie może nadpisać istniejącej paczki'

for ident in "$tmp/age.key" "$tmp/age2.key"; do
  rm -rf "$tmp/restored"
  AGE_IDENTITY="$ident" bash "$OPS/kek-restore.sh" "$tmp/kek.tar.age" "$tmp/restored" >"$tmp/log" 2>&1 || bad "kek-restore błąd: $(cat "$tmp/log")"
  cmp -s "$tmp/restored/secrets.json" "$tmp/keys.json" || bad 'odtworzony secrets.json różni się od oryginału'
  cmp -s "$tmp/restored/age_key" "$tmp/secrets-age.key" || bad 'odtworzony age_key różni się od oryginału'
  [ "$(stat -c %a "$tmp/restored/age_key")" = 600 ] || bad 'age_key powinien mieć 600'
done
AGE_IDENTITY="$tmp/age.key" bash "$OPS/kek-restore.sh" "$tmp/kek.tar.age" "$tmp/restored" >/dev/null 2>&1
[ $? -eq 5 ] || bad 'kek-restore bez FORCE nie może nadpisać (kod 5)'
AGE_IDENTITY="$tmp/age.key" bash "$OPS/kek-restore.sh" --verify-only "$tmp/kek.tar.age" >/dev/null 2>&1 || bad 'verify-only powinien przejść'
age-keygen -o "$tmp/obcy.key" >/dev/null 2>&1
AGE_IDENTITY="$tmp/obcy.key" bash "$OPS/kek-restore.sh" "$tmp/kek.tar.age" "$tmp/r3" >/dev/null 2>&1
[ $? -eq 3 ] || bad 'obcy klucz powinien dać kod 3'

# 5) restore-drill z lokalnego BACKUP_DIR z atrapą restore-test (sprawdza tylko przekazanie zmiennych i metrykę).
cat > "$tmp/restore-test-stub.sh" <<'STUB'
#!/usr/bin/env bash
[ -n "${BACKUP_DIR:-}" ] && [ "${REQUIRE_AUDIT_VERIFY:-}" = 1 ] || exit 9
echo "stub-restore: $BACKUP_DIR"
STUB
chmod +x "$tmp/restore-test-stub.sh"
AGE_IDENTITY="$tmp/age.key" OFFSITE_REMOTE="$tmp/remote" RESTORE_TEST_BIN="$tmp/restore-test-stub.sh" DRILL_METRICS_FILE="$tmp/drill.prom" bash "$OPS/restore-drill.sh" >"$tmp/log" 2>&1 || bad "restore-drill z off-site błąd: $(cat "$tmp/log")"
grep -q 'acos_restore_drill_last_success_timestamp_seconds' "$tmp/drill.prom" || bad 'restore-drill nie zapisał metryki'
# Uszkodzony szyfrogram off-site => kod 4.
printf 'zepsute' >> "$tmp/remote/db-$D.dump.age"
AGE_IDENTITY="$tmp/age.key" OFFSITE_REMOTE="$tmp/remote" RESTORE_TEST_BIN="$tmp/restore-test-stub.sh" bash "$OPS/restore-drill.sh" >/dev/null 2>&1
[ $? -eq 4 ] || bad 'uszkodzona kopia off-site powinna dać kod 4'

# 6) P1-E: bloby w off-site i w restore-drill z off-site.
mkdir -p "$tmp/outb" "$tmp/remoteb"
MINIO_ALIAS=acos/acos-blobs DATABASE_URL=x BACKUP_DIR="$tmp/outb" KEYS_FILE="$tmp/keys.json" AGE_RECIPIENT="$recip" bash "$OPS/backup.sh" >/dev/null 2>&1 || bad 'kopia z blobami (do testu off-site) nie powiodła się'
BACKUP_DIR="$tmp/outb" OFFSITE_REMOTE="$tmp/remoteb" AGE_RECIPIENT="$recip" REQUIRE_BLOBS=1 bash "$OPS/backup-offsite.sh" >"$tmp/log" 2>&1 || bad "off-site z blobami błąd: $(cat "$tmp/log")"
for f in "blobs-$D.tar.age" "blobs-$D.tar.age.sha256" "blobs-$D.sha256" "blobs-$D.tsv"; do
  [ -s "$tmp/remoteb/$f" ] || bad "off-site: brak $f"
done
age -d -i "$tmp/age.key" "$tmp/remoteb/blobs-$D.tar.age" 2>/dev/null | tar -tf - | grep -q "blobs-$D/docs/a.pdf" || bad 'off-site: archiwum blobów nie odszyfrowuje się lub nie zawiera obiektu'
# REQUIRE_BLOBS=1 bez blobów w kopii lokalnej = kod 3 (kopia z sekcji 1 nie ma blobów).
REQUIRE_BLOBS=1 BACKUP_DIR="$tmp/out" OFFSITE_REMOTE="$tmp/remoteb2" AGE_RECIPIENT="$recip" bash "$OPS/backup-offsite.sh" >/dev/null 2>&1
[ $? -eq 3 ] || bad 'REQUIRE_BLOBS=1 bez blobs-* w kopii powinno dać kod 3'
cat > "$tmp/restore-test-blobs-stub.sh" <<'STUB'
#!/usr/bin/env bash
[ -d "$BACKUP_DIR/blobs-$DUMP_DATE" ] && [ -s "$BACKUP_DIR/blobs-$DUMP_DATE.sha256" ] && [ -f "$BACKUP_DIR/blobs-$DUMP_DATE.tsv" ] || exit 9
( cd "$BACKUP_DIR/blobs-$DUMP_DATE" && sha256sum -c --quiet "$BACKUP_DIR/blobs-$DUMP_DATE.sha256" >/dev/null 2>&1 ) || exit 9
STUB
chmod +x "$tmp/restore-test-blobs-stub.sh"
REQUIRE_BLOBS=1 AGE_IDENTITY="$tmp/age.key" OFFSITE_REMOTE="$tmp/remoteb" RESTORE_TEST_BIN="$tmp/restore-test-blobs-stub.sh" bash "$OPS/restore-drill.sh" >"$tmp/log" 2>&1 || bad "restore-drill off-site z blobami błąd: $(cat "$tmp/log")"
# Off-site bez blobów + REQUIRE_BLOBS=1 => kod 7.
mkdir -p "$tmp/remotenb"; cp "$tmp/remoteb/db-$D"* "$tmp/remoteb/keys-$D"* "$tmp/remoteb/counts-$D.tsv" "$tmp/remotenb/"
REQUIRE_BLOBS=1 AGE_IDENTITY="$tmp/age.key" OFFSITE_REMOTE="$tmp/remotenb" RESTORE_TEST_BIN="$tmp/restore-test-blobs-stub.sh" bash "$OPS/restore-drill.sh" >/dev/null 2>&1
[ $? -eq 7 ] || bad 'drill off-site bez blobów przy REQUIRE_BLOBS=1 powinien dać kod 7'
# Uszkodzone archiwum blobów => kod 4.
printf 'zepsute' >> "$tmp/remoteb/blobs-$D.tar.age"
REQUIRE_BLOBS=1 AGE_IDENTITY="$tmp/age.key" OFFSITE_REMOTE="$tmp/remoteb" RESTORE_TEST_BIN="$tmp/restore-test-blobs-stub.sh" bash "$OPS/restore-drill.sh" >/dev/null 2>&1
[ $? -eq 4 ] || bad 'uszkodzone archiwum blobów off-site powinno dać kod 4'

[ "$fail" -eq 0 ] && echo 'offsite-kek.test: OK'
exit "$fail"
