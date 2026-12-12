#!/usr/bin/env bash
# Pkt 7: restore na czystej bazie + weryfikacja łańcucha audytu (kotwica).
# Etap 1: pnpm test:ops (bez Dockera). Etap 2: restore.int.test.sh (Docker, pg17). Etap 3: restore-test.sh na kopii stagingu
# z REQUIRE_AUDIT_VERIFY=1 (verify.js musi przejść). Wymaga: pnpm build, docker, age, psql.
# Zmienne etapu 3: BACKUP_DIR, AGE_IDENTITY (opcjonalnie; bez nich etap 3 pomijany z ostrzeżeniem).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OPS="$(dirname "$HERE")"
ROOT="$(cd "$OPS/../.." && pwd)"
"$OPS/night-guard.sh" || exit $?
command -v flock >/dev/null || { echo 'brak flock' >&2; exit 2; }
exec 9>/tmp/acos-restore-chain.lock
flock -n 9 || { echo 'restore-chain już działa' >&2; exit 1; }
rc=0
echo '== etap 1: test:ops =='; ( cd "$ROOT" && pnpm test:ops ) || rc=1
echo '== etap 2: restore.int.test.sh =='; bash "$OPS/test/restore.int.test.sh" || rc=1
if [ -n "${BACKUP_DIR:-}" ] && [ -n "${AGE_IDENTITY:-}" ]; then
  echo '== etap 3: restore-test.sh + weryfikacja audytu =='
  REQUIRE_AUDIT_VERIFY=1 RESTORE_REPORT="${RESTORE_REPORT:-$ROOT/docs/reports/restore-staging-$(TZ=Europe/Warsaw date +%F).txt}" bash "$OPS/restore-test.sh" || rc=1
else
  echo 'uwaga: brak BACKUP_DIR/AGE_IDENTITY, etap 3 (kopia stagingu) pominięty' >&2
fi
[ "$rc" -eq 0 ] && echo 'restore-chain: OK' || echo 'restore-chain: BŁĄD' >&2
exit "$rc"
