#!/usr/bin/env bash
# Swieza instalacja ma komplet (audyt 2026-12-07, blokery 1, 2, 4): strumienie NATS przez nats-box PRZED startem core
# (bez CLI nats na hoscie), app.env instancji, brak sekretu superusera w core i agent-worker, port NATS niewystawiony,
# agent-worker z jawnym trybem LLM, trwale magazyny. Docker jest atrapa; gdy jest prawdziwy docker, dodatkowo
# walidujemy wynikowa konfiguracje przez `docker compose config` (bez startu kontenerow).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=infra/install/test/lib.sh
. "$HERE/lib.sh"
fail=0
bad() { echo "BŁĄD: $*" >&2; fail=1; }

REAL_DOCKER="$(command -v docker 2>/dev/null || true)"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
setup_stubs "$tmp"
rm -f "$tmp/bin/nats"   # host bez CLI nats
export PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/docker.log"
: > "$DOCKER_LOG"
root="$tmp/inst"

install_inst "$root" swieza 3201 >"$tmp/out" 2>&1 || bad "install bez CLI nats nie przeszedl: $(cat "$tmp/out")"
d="$root/swieza"

# 1. Strumienie przez nats-box, w sieci projektu, przed pelnym startem core.
ln_box=$(grep -n 'run --rm --network acos-swieza_internal' "$DOCKER_LOG" | head -1 | cut -d: -f1)
ln_core=$(grep -n -- '--wait --wait-timeout 180$' "$DOCKER_LOG" | head -1 | cut -d: -f1)
[ -n "$ln_box" ] || bad 'brak uruchomienia nats-box dla strumieni'
[ -n "$ln_box" ] && [ -n "$ln_core" ] && [ "$ln_box" -lt "$ln_core" ] || bad 'strumienie NATS musza powstac przed startem core'
grep 'run --rm --network' "$DOCKER_LOG" | grep -q 'natsio/nats-box' || bad 'nats-box: nieoczekiwany obraz'
grep 'natsio/nats-box' "$DOCKER_LOG" | grep -q 'nats_core_password:/run/nats_password:ro' || bad 'nats-box: haslo konta core montowane tylko do odczytu'
grep 'natsio/nats-box' "$DOCKER_LOG" | grep -q 'NATS_USER=core' || bad 'nats-box: strumienie zakladane kontem core'
grep -q -- 'run --rm --build -T migrate' "$DOCKER_LOG" || bad 'migrate bez --build'
grep -q 'strumienie NATS zastosowane' "$tmp/out" || bad 'brak komunikatu o strumieniach'

# 2. Pliki konfiguracji aplikacji.
[ -f "$d/app.env" ] && [ "$(stat -c %a "$d/app.env")" = 600 ] || bad 'app.env brak lub prawa inne niz 600'
grep -qx "ACOS_APP_ENV_FILE=$d/app.env" "$d/compose.env" || bad 'compose.env bez ACOS_APP_ENV_FILE'
echo '# edycja operatora' >> "$d/app.env"
install_inst "$root" swieza 3201 >/dev/null 2>&1 || bad 'drugi install nie przeszedl'
grep -q 'edycja operatora' "$d/app.env" || bad 'install nadpisal app.env operatora'

# 2b. compose.env: ponowny install zachowuje wartosci operatora (poza blokiem zarzadzanym) i odtwarza zarzadzane.
echo 'AUDIT_WORM_HOST_DIR=/srv/worm-operatora' >> "$d/compose.env"
sed -i 's#^APP_PORT=.*#APP_PORT=9999#' "$d/compose.env"
install_inst "$root" swieza 3201 >/dev/null 2>&1 || bad 'trzeci install nie przeszedl'
grep -qx 'AUDIT_WORM_HOST_DIR=/srv/worm-operatora' "$d/compose.env" || bad 'install nadpisal wartosc operatora w compose.env'
grep -qx 'APP_PORT=3201' "$d/compose.env" && [ "$(grep -c '^APP_PORT=' "$d/compose.env")" -eq 1 ] || bad 'blok zarzadzany compose.env nieodtworzony lub zdublowany'
[ "$(stat -c %a "$d/compose.env")" = 600 ] || bad 'compose.env: prawa inne niz 600'

# 2c. Fake LLM fail-closed: bez jawnej zgody operatora install odmawia (kod 2); realny dostawca w app.env przechodzi bez zgody.
install_inst "$root" fakeoff 3202 ACOS_LLM_ALLOW_FAKE=0 >"$tmp/out_fake" 2>&1 && bad 'install bez zgody na fake LLM nie odmowil'
grep -q 'brak realnego dostawcy LLM' "$tmp/out_fake" || bad 'brak czytelnego bledu o fake LLM'
printf 'ACOS_LLM_PROVIDER=anthropic\nLLM_ANTHROPIC_API_KEY=sk-test\nLLM_ANTHROPIC_MODEL=m-1\n' >> "$root/fakeoff/app.env"
install_inst "$root" fakeoff 3202 ACOS_LLM_ALLOW_FAKE=0 >"$tmp/out_real" 2>&1 || bad "install z realnym dostawca nie przeszedl: $(cat "$tmp/out_real")"

# 2d. Wersja Docker Compose < 2.24: czytelny blad.
DOCKER_COMPOSE_VERSION=2.23.3 install_inst "$root" stary 3203 >"$tmp/out_old" 2>&1 && bad 'install na Compose 2.23 nie odmowil'
grep -q 'Docker Compose >= 2.24' "$tmp/out_old" || bad 'brak czytelnego bledu o wersji Compose'

# 3. Konfiguracja Compose po interpolacji (tylko gdy jest prawdziwy docker z pluginem compose).
if [ -n "$REAL_DOCKER" ] && "$REAL_DOCKER" compose version >/dev/null 2>&1; then
  cfg="$tmp/config.json"
  if "$REAL_DOCKER" compose -p acos-swieza -f "$REPO/infra/compose/docker-compose.yml" --env-file "$d/compose.env" --profile core config --format json > "$cfg" 2>"$tmp/cfg.err"; then
    jq -e '.services.core.environment.ACOS_PERSISTENT_STORES == "1"' "$cfg" >/dev/null || bad 'core bez ACOS_PERSISTENT_STORES=1'
    jq -e '.services.core.environment.ACOS_DB_APP_USER == "acos_app"' "$cfg" >/dev/null || bad 'core bez ACOS_DB_APP_USER'
    jq -e '.services.core.environment.ACOS_DB_REQUIRE_NONSUPERUSER == "1"' "$cfg" >/dev/null || bad 'core bez wymuszenia nie-superusera'
    jq -e '.services["agent-worker"].environment.ACOS_LLM_PROVIDER == "fake" and .services["agent-worker"].environment.ACOS_LLM_ALLOW_FAKE == "1"' "$cfg" >/dev/null || bad 'agent-worker bez jawnej zgody operatora na fake LLM (app.env)'
    jq -e '.services.core.environment.NATS_USER == "core" and (.services.core.environment | has("NATS_TOKEN_FILE") | not)' "$cfg" >/dev/null || bad 'core bez konta NATS core'
    jq -e '.services["agent-worker"].environment.NATS_USER == "agent-worker" and (.services["agent-worker"].environment | has("NATS_TOKEN_FILE") | not)' "$cfg" >/dev/null || bad 'worker bez konta NATS agent-worker'
    jq -e '[.services.core.secrets[]?.source] | (index("nats_worker_password") | not) and (index("nats_core_password") != null)' "$cfg" >/dev/null || bad 'core ma hasla NATS innych uslug'
    jq -e '[.services["agent-worker"].secrets[]?.source] | (index("nats_core_password") | not) and (index("nats_worker_password") != null)' "$cfg" >/dev/null || bad 'worker ma haslo NATS core'
    jq -e '.services.core.environment.HR_ENABLED == "0"' "$cfg" >/dev/null || bad 'flaga HR_ENABLED nie pochodzi z app-defaults.env'
    jq -e '.services.core.environment.ACOS_AI_DISCLOSURE_ENABLED == "1"' "$cfg" >/dev/null || bad 'core bez ujawnienia AI'
    for s in core agent-worker; do
      jq -e --arg s "$s" '[.services[$s].secrets[]?.source] | index("postgres_password") | not' "$cfg" >/dev/null || bad "$s dostaje sekret superusera"
      jq -e --arg s "$s" '(.services[$s].environment | has("POSTGRES_PASSWORD_FILE")) | not' "$cfg" >/dev/null || bad "$s ma POSTGRES_PASSWORD_FILE"
    done
    jq -e '(.services.nats.ports // []) | length == 0' "$cfg" >/dev/null || bad 'NATS wystawiony na host'
  else
    bad "docker compose config nie przeszedl: $(cat "$tmp/cfg.err")"
  fi
else
  echo 'fresh-install: brak prawdziwego dockera, pominieto walidacje docker compose config'
fi

[ "$fail" -eq 0 ] && echo 'fresh-install: OK'
exit "$fail"
