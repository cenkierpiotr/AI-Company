#!/usr/bin/env bash
# Aktualizacja instancji z kopia przed i rollbackiem (M6-T08). Uzycie: update.sh <git-ref>
# Zmienne: INSTANCE_NAME, INSTANCE_ROOT, REPO_ROOT, DOCKER, BACKUP_CMD (domyslnie infra/ops/backup.sh).
set -euo pipefail
ROOT="${REPO_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
DOCKER="${DOCKER:-docker}"
REF="${1:-}"; [ -n "$REF" ] || { echo "update: podaj git-ref" >&2; exit 2; }
NAME="${INSTANCE_NAME:?ustaw INSTANCE_NAME}"
DIR="${INSTANCE_ROOT:-/srv/acos}/$NAME"
[ -f "$DIR/compose.env" ] || { echo "update: brak instancji $NAME" >&2; exit 2; }
# Instancja sprzed rozdzielenia sekretow workera (P1-A) nie wystartuje z nowym compose: sciezka migracji to ponowne install.sh.
for k in ACOS_DB_WORKER_PASSWORD_FILE ACOS_WORKER_ENV_FILE ACOS_COMPOSE_PROFILES; do
  grep -q "^$k=" "$DIR/compose.env" || { echo "update: compose.env instancji $NAME nie ma $k (instancja sprzed zmian); uruchom najpierw install.sh z tymi samymi INSTANCE_NAME/APP_PORT, potem update.sh" >&2; exit 2; }
done
# Profile instancji (core, docs, monitoring) zapisane przez install.sh: update odswieza obrazy wszystkich uruchomionych uslug.
PROFILE_ARGS=()
IFS=, read -ra _profs <<< "$(grep '^ACOS_COMPOSE_PROFILES=' "$DIR/compose.env" | tail -n1 | cut -d= -f2-)"
for _p in "${_profs[@]}"; do PROFILE_ARGS+=(--profile "$_p"); done
DC=("$DOCKER" compose -p "acos-$NAME" -f "$ROOT/infra/compose/docker-compose.yml" --env-file "$DIR/compose.env" "${PROFILE_ARGS[@]}")
# Migracje kontem admina w efemerycznym kontenerze migrate (runtime core nie ma sekretu superusera).
DCA=("$DOCKER" compose -p "acos-$NAME" -f "$ROOT/infra/compose/docker-compose.yml" --env-file "$DIR/compose.env" --profile core --profile admin)
START=$(date +%s)

BACKUP_CMD="${BACKUP_CMD:-$ROOT/infra/ops/backup.sh}"
# Kopia ze zmiennymi instancji (DATABASE_URL, PGPASSFILE, KEYS_FILE, AGE_RECIPIENT, off-site) z backup.env, tworzonego przez install.sh.
BENV="$DIR/backup.env"
[ -f "$BENV" ] || { echo "update: brak $BENV (uruchom install.sh, ktory go tworzy)" >&2; exit 2; }
rc=0
( set -a; . "$BENV"; set +a; bash "$BACKUP_CMD" ) || rc=$?
if [ "$rc" -eq 75 ]; then
  echo "update: cisza nocna (kopia przed aktualizacja zwrocila 75); nic nie zmieniono, uruchom update.sh poza godzinami ciszy nocnej" >&2
  exit 75
fi
[ "$rc" -eq 0 ] || { echo "update: kopia przed aktualizacja nie powiodla sie (kod $rc), aktualizacja przerwana" >&2; exit "$rc"; }
PREV=$(git -C "$ROOT" rev-parse HEAD)

deploy() {
  git -C "$ROOT" checkout -q "$1" || return 1
  # Migracja PRZED startem nowego core (z --build: obraz migrate z biezacego kodu); baza i NATS musza dzialac.
  "${DC[@]}" up -d --build --wait --wait-timeout 180 postgres nats || return 1
  "${DCA[@]}" run --rm --build -T migrate || return 1
  "${DC[@]}" up -d --build --wait --wait-timeout 180 || return 1
}
if deploy "$REF"; then
  echo "update: OK ($REF, $(( $(date +%s) - START ))s)"
else
  echo "update: BLAD, rollback do $PREV" >&2
  git -C "$ROOT" checkout -q "$PREV"
  "${DC[@]}" up -d --build --wait --wait-timeout 180
  echo "update: rollback wykonany; jesli migracja zdazyla zmienic schemat, stary kod moze byc z nim niezgodny: przywroc dane z kopii w $DIR/backups (infra/ops/restore.sh)" >&2
  exit 1
fi
