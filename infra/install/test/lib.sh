#!/usr/bin/env bash
# Wspolne atrapy dla testow instalatora: docker (zapisuje wywolania, opcjonalnie failuje) i nats.
# shellcheck shell=bash
INSTALL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="$(cd "$INSTALL_DIR/../.." && pwd)"

setup_stubs() {
  local dir="$1"
  mkdir -p "$dir/bin"
  cat > "$dir/bin/docker" <<'STUB'
#!/usr/bin/env bash
# Zapis wywolania; "compose version" zawsze ok; "up" failuje, gdy w REPO_ROOT jest plik BAD.
echo "$*" >> "${DOCKER_LOG:?}"
case "$*" in
  *"compose version --short"*) echo "${DOCKER_COMPOSE_VERSION:-2.29.1}"; exit 0 ;;
  *"compose version"*) exit 0 ;;
  *"service-token-cli"*) echo "eyJhbGciOiJIUzI1NiJ9.eyJhZ2VudF9pZCI6IngifQ.s$RANDOM$RANDOM$(date +%N)"; exit 0 ;;
  *" cp "*) printf '{}' > "${@: -1}"; exit 0 ;;
  *" up "*) [ -f "${REPO_ROOT:-/nonexistent}/BAD" ] && exit 1 ;;
esac
exit 0
STUB
  cat > "$dir/bin/nats" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
  chmod +x "$dir/bin/docker" "$dir/bin/nats"
}

# install_inst <root> <nazwa> <port> [dodatkowe zmienne env...]
install_inst() {
  local root="$1" name="$2" port="$3"; shift 3
  # ACOS_LLM_ALLOW_FAKE=1: jawna zgoda operatora na fake LLM (bez niej install odmawia); test odmowy nadpisuje wartoscia 0.
  env INSTANCE_ROOT="$root" INSTANCE_NAME="$name" APP_PORT="$port" INSTALL_TIMERS=off ACOS_LLM_ALLOW_FAKE=1 "$@" bash "$INSTALL_DIR/install.sh"
}
