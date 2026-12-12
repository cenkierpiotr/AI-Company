#!/usr/bin/env bash
# Wykrywanie wymagan hosta dla kreatora instalacji. Wymaga wizard-i18n.sh (msg).
# Funkcje: have, port_busy, detect_os, check_deps (ustawia MISSING_TOOLS, DEPS_PROBLEMS), deps_install_commands.
# shellcheck shell=bash disable=SC2034

have() { command -v "$1" >/dev/null 2>&1; }

# port_busy <port>: 0 gdy cos nasluchuje na porcie (ss, a gdy brak ss, proba polaczenia na loopbacku).
port_busy() {
  local p="$1"
  if have ss; then
    ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]${p}\$"
  else
    (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null
  fi
}

# detect_os: ustawia OS_ID, OS_LIKE, OS_CODENAME z ${OS_RELEASE_FILE:-/etc/os-release}; DEBIAN_FAMILY=1 dla Debiana/Ubuntu.
detect_os() {
  OS_ID=""; OS_LIKE=""; OS_CODENAME=""; DEBIAN_FAMILY=0
  local f="${OS_RELEASE_FILE:-/etc/os-release}" k v
  [ -r "$f" ] || return 0
  while IFS='=' read -r k v; do
    v="${v%\"}"; v="${v#\"}"
    case "$k" in
      ID) OS_ID="$v" ;;
      ID_LIKE) OS_LIKE="$v" ;;
      VERSION_CODENAME) OS_CODENAME="$v" ;;
      UBUNTU_CODENAME) UBUNTU_CN="$v" ;;
    esac
  done < "$f"
  [[ "$OS_ID" =~ ^[a-z]+$ ]] || OS_ID=""
  [[ "$OS_CODENAME" =~ ^[a-z0-9]+$ ]] || OS_CODENAME=""
  case "$OS_ID $OS_LIKE" in *ubuntu*|*debian*) DEBIAN_FAMILY=1 ;; esac
  # Pochodne (np. Mint) uzywaja repozytorium bazowego.
  case "$OS_ID" in
    ubuntu|debian) DOCKER_DISTRO="$OS_ID" ;;
    *) case "$OS_LIKE" in *ubuntu*) DOCKER_DISTRO=ubuntu; [[ "${UBUNTU_CN:-}" =~ ^[a-z0-9]+$ ]] && OS_CODENAME="$UBUNTU_CN" ;; *) DOCKER_DISTRO=debian ;; esac ;;
  esac
}

# compose_version_ok <wersja>: 0 gdy >= 2.24.
compose_version_ok() {
  local v="${1#v}"
  [[ "$v" =~ ^([0-9]+)\.([0-9]+) ]] || return 1
  [ "${BASH_REMATCH[1]}" -gt 2 ] || { [ "${BASH_REMATCH[1]}" -eq 2 ] && [ "${BASH_REMATCH[2]}" -ge 24 ]; }
}

free_disk_gb() { # free_disk_gb <sciezka> (najblizszy istniejacy katalog nadrzedny)
  local p="$1"
  while [ ! -d "$p" ] && [ "$p" != / ]; do p="$(dirname "$p")"; done
  df -Pk "$p" 2>/dev/null | awk 'NR==2 {printf "%d", $4/1048576}'
}

total_ram_mb() { awk '/^MemTotal:/ {printf "%d", $2/1024}' "${MEMINFO_FILE:-/proc/meminfo}" 2>/dev/null; }

# check_deps: wypisuje raport. Ustawia MISSING_TOOLS (tablica nazw polecen), DEPS_PROBLEMS (liczba problemow innych niz brak narzedzi).
check_deps() {
  MISSING_TOOLS=(); DEPS_PROBLEMS=0
  local t
  msg deps_head
  for t in docker git openssl curl jq age-keygen; do
    if have "$t"; then msg dep_ok "$t"; else msg dep_miss "$t"; MISSING_TOOLS+=("$t"); fi
  done
  if have docker; then
    local cv
    cv="$(docker compose version --short 2>/dev/null | head -n1 | tr -d 'v[:space:]')" || cv=""
    if [ -z "$cv" ]; then
      msg dep_miss "docker compose (v2)"; MISSING_TOOLS+=("docker-compose-plugin")
    elif compose_version_ok "$cv"; then
      msg dep_ok "docker compose $cv"
    else
      msg dep_warn "$(msg dep_compose_old "$cv")"; MISSING_TOOLS+=("docker-compose-plugin")
    fi
    if ! docker info >/dev/null 2>&1; then msg dep_warn "$(msg dep_dockeracc)"; DEPS_PROBLEMS=$((DEPS_PROBLEMS + 1)); fi
  fi
  local p
  # Przy ponownej instalacji istniejacej instancji jej wlasne porty sa zajete przez nia sama.
  if [ "${EXISTING_INSTANCE:-0}" != 1 ]; then
    for p in "$APP_PORT" "$((APP_PORT + 2000))"; do
      if port_busy "$p"; then msg dep_warn "$(msg dep_port "$p")"; DEPS_PROBLEMS=$((DEPS_PROBLEMS + 1)); else msg dep_ok "port $p"; fi
    done
  fi
  local gb ram mingb="${ACOS_MIN_DISK_GB:-10}" minram="${ACOS_MIN_RAM_MB:-4096}"
  gb="$(free_disk_gb "$INSTANCE_ROOT")"; gb="${gb:-0}"
  if [ "$gb" -ge "$mingb" ]; then msg dep_ok "$(msg dep_disk "$gb" "$mingb")"; else msg dep_warn "$(msg dep_disk "$gb" "$mingb")"; DEPS_PROBLEMS=$((DEPS_PROBLEMS + 1)); fi
  ram="$(total_ram_mb)"; ram="${ram:-0}"
  if [ "$ram" -ge "$minram" ]; then msg dep_ok "$(msg dep_ram "$ram" "$minram")"; else msg dep_warn "$(msg dep_ram "$ram" "$minram")"; DEPS_PROBLEMS=$((DEPS_PROBLEMS + 1)); fi
  msg dep_node
}

# deps_install_commands: wypisuje polecenia (jedno na linie) instalujace MISSING_TOOLS na Debianie/Ubuntu.
# Zadnego curl|bash: klucz repozytorium Dockera jest pobierany do pliku, a repozytorium dopisane jawnie.
deps_install_commands() {
  local s="${SUDO:-}" pkgs=() docker_needed=0 t
  for t in "${MISSING_TOOLS[@]}"; do
    case "$t" in
      docker|docker-compose-plugin) docker_needed=1 ;;
      age-keygen) pkgs+=(age) ;;
      *) pkgs+=("$t") ;;
    esac
  done
  [ "$docker_needed" = 1 ] && pkgs+=(ca-certificates curl)
  if [ "${#pkgs[@]}" -gt 0 ]; then
    echo "${s:+$s }apt-get update"
    echo "${s:+$s }apt-get install -y ${pkgs[*]}"
  fi
  if [ "$docker_needed" = 1 ]; then
    local cn="${OS_CODENAME:-stable}" dd="${DOCKER_DISTRO:-debian}"
    echo "${s:+$s }install -m 0755 -d /etc/apt/keyrings"
    echo "${s:+$s }curl -fsSL https://download.docker.com/linux/$dd/gpg -o /etc/apt/keyrings/docker.asc"
    echo "${s:+$s }chmod a+r /etc/apt/keyrings/docker.asc"
    echo "echo \"deb [arch=\$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$dd $cn stable\" | ${s:+$s }tee /etc/apt/sources.list.d/docker.list >/dev/null"
    echo "${s:+$s }apt-get update"
    echo "${s:+$s }apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin"
  fi
}
