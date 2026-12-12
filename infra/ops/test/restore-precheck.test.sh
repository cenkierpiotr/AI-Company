#!/usr/bin/env bash
# Testy restore-test.sh, które nie potrzebują Dockera: kontrole wstępne i czytelne błędy.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
RESTORE="$HERE/../restore-test.sh"
# shellcheck source=infra/ops/test/lib.sh
. "$HERE/lib.sh"
fail=0
bad() { echo "BŁĄD: $*" >&2; fail=1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
setup_stubs "$tmp"
make_age_key "$tmp"
mkdir -p "$tmp/out"
printf '{"kek-1":"c2VrcmV0"}\n' > "$tmp/keys.json"
export PATH="$tmp/bin:$PATH"
D=$(TZ=Europe/Warsaw date -d "@$NIGHT_GUARD_NOW_EPOCH" +%F)

( DATABASE_URL=x BACKUP_DIR="$tmp/out" KEYS_FILE="$tmp/keys.json" AGE_RECIPIENT="$(cat "$tmp/age.pub")" bash "$HERE/../backup.sh" ) >/dev/null 2>&1 || bad 'przygotowanie kopii nie powiodło się'

# 1) Odtworzenie bez pliku kluczy: czytelny błąd (kod 3), zanim cokolwiek ruszy Dockera.
mv "$tmp/out/keys-$D.tar.age" "$tmp/keys.hidden"
BACKUP_DIR="$tmp/out" AGE_IDENTITY="$tmp/age.key" bash "$RESTORE" >"$tmp/log" 2>&1
code=$?
[ "$code" -eq 3 ] || bad "brak archiwum kluczy powinien dać kod 3, jest $code"
grep -qiE 'pliku? kluczy' "$tmp/log" || bad 'komunikat o braku pliku kluczy nieczytelny'
grep -qiE 'co zrobić|odtwórz|archiw' "$tmp/log" || bad 'komunikat bez wskazówki naprawczej (Actionable Error)'
mv "$tmp/keys.hidden" "$tmp/out/keys-$D.tar.age"

# 2) Uszkodzony dump: suma kontrolna nie przechodzi (kod 4).
echo 'zepsute' >> "$tmp/out/db-$D.dump"
BACKUP_DIR="$tmp/out" AGE_IDENTITY="$tmp/age.key" bash "$RESTORE" >"$tmp/log" 2>&1
[ $? -eq 4 ] || bad 'uszkodzony dump powinien dać kod 4'
grep -qi 'suma kontrolna' "$tmp/log" || bad 'komunikat o sumie kontrolnej'

# 3) Cisza nocna: odmowa (kod 75).
NIGHT_GUARD_NOW_EPOCH="$(TZ=UTC date -d '2026-12-01 18:30:00' +%s)" BACKUP_DIR="$tmp/out" AGE_IDENTITY="$tmp/age.key" bash "$RESTORE" >/dev/null 2>&1
[ $? -eq 75 ] || bad 'restore w ciszy nocnej powinien dać kod 75'

[ "$fail" -eq 0 ] && echo 'restore-precheck.test: OK'
exit "$fail"
