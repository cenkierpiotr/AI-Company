#!/usr/bin/env bash
# Harmonogramowany przebieg kopii: backup.sh, potem backup-offsite.sh. Wolany z systemd timera lub crona.
# Konfiguracja z pliku ACOS_BACKUP_ENV (domyslnie /etc/acos/backup.env, chmod 600, POZA repo). Zmienne jak w backup.sh i backup-offsite.sh.
# Off-site jest wymagany: brak OFFSITE_REMOTE = blad (kod 2), chyba ze swiadomie ACOS_ALLOW_NO_OFFSITE=1 (zalogowane ostrzezenie).
# Kody: jak w backup.sh / backup-offsite.sh (0, 2, 3, 4, 75).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"

"$HERE/night-guard.sh" || exit $?

ENV_FILE="${ACOS_BACKUP_ENV:-/etc/acos/backup.env}"
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck source=/dev/null
  . "$ENV_FILE"
  set +a
fi

if [ -z "${OFFSITE_REMOTE:-}" ] && [ "${ACOS_ALLOW_NO_OFFSITE:-0}" != 1 ]; then
  echo "backup-run: brak OFFSITE_REMOTE. Kopia tylko lokalna nie chroni przed utrata hosta. Ustaw OFFSITE_REMOTE albo, swiadomie, ACOS_ALLOW_NO_OFFSITE=1." >&2
  exit 2
fi

"$HERE/backup.sh"
if [ -n "${OFFSITE_REMOTE:-}" ]; then
  "$HERE/backup-offsite.sh"
else
  echo "backup-run: UWAGA, pomijam off-site (ACOS_ALLOW_NO_OFFSITE=1)" >&2
fi
