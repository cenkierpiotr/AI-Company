#!/usr/bin/env bash
# Aktualizacja: kopia przed, sukces na dobrym ref, rollback na zlym (atrapa docker failuje, gdy w repo jest plik BAD).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=infra/install/test/lib.sh
. "$HERE/lib.sh"
fail=0
bad() { echo "BŁĄD: $*" >&2; fail=1; }

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
setup_stubs "$tmp"
export PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/docker.log"
: > "$DOCKER_LOG"
root="$tmp/inst"

# Tymczasowe repo z trzema commitami: v1 (dobry), v2 (dobry), v3 (zawiera BAD).
r="$tmp/repo"; mkdir -p "$r/infra/compose" "$r/infra/ops"
git -C "$r" init -q -b main
git -C "$r" config user.email t@t; git -C "$r" config user.name t
echo 'name: x' > "$r/infra/compose/docker-compose.yml"
echo v1 > "$r/VERSION"; git -C "$r" add -A; git -C "$r" commit -qm v1; git -C "$r" tag v1
echo v2 > "$r/VERSION"; git -C "$r" commit -qam v2; git -C "$r" tag v2
echo bad > "$r/BAD"; git -C "$r" add -A; git -C "$r" commit -qm v3; git -C "$r" tag v3
git -C "$r" checkout -q v1

# Instancja już zainstalowana (bez drogi przez install.sh, które używa swojego REPO).
install_inst "$root" firma-a 3101 >/dev/null 2>&1 || bad 'install bazowy'
cat > "$tmp/backup.sh" <<'B'
#!/usr/bin/env bash
echo "$BACKUP_DIR" > "${BACKUP_MARK:?}"
# Skrypt kopii wymaga zmiennych z backup.env (audyt P1-1).
[ -n "${DATABASE_URL:-}" ] && [ -n "${KEYS_FILE:-}" ] && [ -n "${AGE_RECIPIENT:-}" ] || exit 9
B
export BACKUP_MARK="$tmp/backup.mark"

upd() { env REPO_ROOT="$r" INSTANCE_ROOT="$root" INSTANCE_NAME=firma-a BACKUP_CMD="$tmp/backup.sh" bash "$INSTALL_DIR/update.sh" "$@"; }

: > "$DOCKER_LOG"
upd v2 >"$tmp/o1" 2>&1 || bad "update na v2 nie powiódł się: $(cat "$tmp/o1")"
[ -s "$BACKUP_MARK" ] || bad 'kopia nie wykonana przed aktualizacją'
[ "$(git -C "$r" rev-parse HEAD)" = "$(git -C "$r" rev-parse v2)" ] || bad 'HEAD nie wskazuje v2 po udanej aktualizacji'
# Migracja przez kontener migrate (profil admin), nie przez exec core, i PRZED pelnym up.
grep -q -- 'run --rm --build -T migrate' "$DOCKER_LOG" || bad 'brak migracji przez kontener migrate'
grep -q ' exec ' "$DOCKER_LOG" && bad 'migracja nie moze isc przez exec core'
ln_mig=$(grep -n -- 'run --rm --build -T migrate' "$DOCKER_LOG" | head -1 | cut -d: -f1)
ln_up=$(grep -n -- '--wait --wait-timeout 180$' "$DOCKER_LOG" | head -1 | cut -d: -f1)
[ -n "$ln_mig" ] && [ -n "$ln_up" ] && [ "$ln_mig" -lt "$ln_up" ] || bad 'migracja musi poprzedzac pelny up'

rm -f "$BACKUP_MARK"
upd v3 >"$tmp/o2" 2>&1; rc=$?
[ "$rc" -ne 0 ] || bad 'update na v3 (BAD) powinien zakończyć się błędem'
[ -s "$BACKUP_MARK" ] || bad 'kopia nie wykonana przed update v3'
[ "$(git -C "$r" rev-parse HEAD)" = "$(git -C "$r" rev-parse v2)" ] || bad 'rollback nie wrócił do v2'
grep -q 'rollback' "$tmp/o2" || bad 'brak komunikatu o rollbacku'
rm -f "$r/BAD" 2>/dev/null

upd >/dev/null 2>&1 && bad 'brak git-ref powinien być błędem'

[ "$fail" -eq 0 ] && echo 'update-rollback: OK'
exit "$fail"
