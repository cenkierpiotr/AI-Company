#!/usr/bin/env bash
# Dwie instancje na jednym hoscie nie wspoldziela portow, kluczy, sekretow ani wolumenow.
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

install_inst "$root" firma-a 3101 >/dev/null 2>&1 || bad 'install A'
install_inst "$root" firma-b 3102 >/dev/null 2>&1 || bad 'install B'
install_inst "$root" firma-c 3101 >/dev/null 2>&1 && bad 'duplikat portu 3101 przyjęty'
[ -d "$root/firma-c" ] && bad 'instancja z duplikatem portu zostawiła katalog'

a="$root/firma-a"; b="$root/firma-b"
[ "$(grep ^APP_PORT= "$a/compose.env")" != "$(grep ^APP_PORT= "$b/compose.env")" ] || bad 'ten sam port'
[ "$(grep ^INSTANCE_NAME= "$a/compose.env")" != "$(grep ^INSTANCE_NAME= "$b/compose.env")" ] || bad 'ta sama nazwa projektu Compose'
[ "$(cat "$a/agent_id")" != "$(cat "$b/agent_id")" ] || bad 'ten sam AGENT_ID'
for s in postgres_password nats_core_password nats_worker_password agent_service_token minio_root_password age.key; do
  cmp -s "$a/secrets/$s" "$b/secrets/$s" && bad "wspólny sekret $s"
done
# Ścieżki sekretów każdej instancji wskazują wyłącznie na jej katalog.
grep -E '_FILE=' "$a/compose.env" | grep -v "$a/" && bad 'A wskazuje poza własny katalog'
grep -E '_FILE=' "$b/compose.env" | grep -v "$b/" && bad 'B wskazuje poza własny katalog'
# Projekty Compose są różne, więc wolumeny nazwane (pgdata, natsdata, minio-data) mają inne prefiksy.
grep -q 'compose -p acos-firma-a' "$DOCKER_LOG" && grep -q 'compose -p acos-firma-b' "$DOCKER_LOG" || bad 'brak dwóch projektów Compose'

# Statycznie: plik Compose nie może mieć wolumenów zewnętrznych, bind-mountów hosta ani container_name.
COMPOSE="$REPO/infra/compose/docker-compose.yml"
grep -nE 'external:\s*true|container_name:' "$COMPOSE" && bad 'Compose łamie izolację (external/container_name)'
grep -nE '^\s*-\s*(/|~)[^:]*:' "$COMPOSE" | grep -v '/run/secrets' && bad 'bind-mount ścieżki bezwzględnej hosta'
grep -nE '"[0-9]+:[0-9]+"' "$COMPOSE" | grep -v '127.0.0.1' && bad 'port publikowany bez wiązania do 127.0.0.1'

[ "$fail" -eq 0 ] && echo 'multi-instance-isolation: OK'
exit "$fail"
