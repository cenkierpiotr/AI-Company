#!/usr/bin/env bash
# Test smoke-p0.sh z atrapa `docker` (bez Dockera): zielony scenariusz swiezej instalacji i scenariusze porazek.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
SMOKE="$HERE/../smoke-p0.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
rc=0

# Atrapa docker: zachowanie sterowane zmiennymi FAKE_*; kontenery nazwane jak w install.sh (acos-<inst>-<usluga>-1).
cat > "$TMP/docker" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  ps)
    for a in "$@"; do case "$a" in *service=core) svc=core;; *service=postgres) svc=postgres;; *service=nats) svc=nats;; esac; done
    [ "$svc" = core ] && [ -n "${FAKE_NO_CORE:-}" ] && exit 0
    echo "id-$svc acos-demo"
    ;;
  inspect) echo "${FAKE_HEALTH:-healthy}" ;;
  exec)
    shift
    [ "$1" = "-i" ] && shift
    c="$1"; shift
    case "$c" in
      id-core)
        case "$1" in
          printenv)
            case "$2" in
              ACOS_DB_APP_USER) printf '%s' "${FAKE_APP_USER-acos_app}" ;;
              AUDIT_WORM_DIR) echo /var/lib/acos-worm ;;
              BANK_EXEC_ENABLED) echo "${FAKE_BANK:-0}" ;;
              *) exit 1 ;;
            esac ;;
          node) echo "${FAKE_PROBE:-200 ok 401 200 token}" ;;
          sh) [ -z "${FAKE_WORM_RO:-}" ] ;;
        esac ;;
      id-postgres) cat >/dev/null; echo "${FAKE_FLAGS-0000}" ;;
      id-nats) [ -z "${FAKE_NO_DLQ:-}" ] && echo '{"streams":[{"name": "DLQ"}]}' ;;
    esac ;;
esac
STUB
chmod +x "$TMP/docker"

run() { env ACOS_DOCKER="$TMP/docker" ACOS_INSTANCE=demo "$@" bash "$SMOKE" 2>&1; }
expect() { # nazwa oczekiwany_kod wzorzec -- zmienne...
  local name="$1" want="$2" pat="$3"
  shift 4
  out="$(run "$@")"; got=$?
  if [ "$got" -ne "$want" ] || ! grep -q -- "$pat" <<<"$out"; then
    echo "smoke-p0.test: $name: kod $got (oczekiwano $want), wzorzec '$pat'" >&2
    echo "$out" >&2
    rc=1
  fi
}

expect "swieza instalacja przechodzi" 0 "SMOKE P0: OK" -- FAKE_X=1
expect "brak ACOS_DB_APP_USER" 1 "laczy sie jako superuser" -- FAKE_APP_USER=
expect "rola z uprawnieniami" 1 "podwyzszone uprawnienia" -- FAKE_FLAGS=1000
expect "rola bez wiersza (NOLOGIN)" 1 "nie ma LOGIN" -- FAKE_FLAGS=
expect "WORM tylko do odczytu" 1 "niezapisywalny" -- FAKE_WORM_RO=1
expect "brak strumienia DLQ" 1 "DLQ nie istnieje" -- FAKE_NO_DLQ=1
expect "bank wlaczony" 1 "bank-exec wlaczony" -- FAKE_BANK=1
expect "metryki bez ochrony" 1 "/metrics: bez tokenu=200" -- "FAKE_PROBE=200 ok 200 200 token"
expect "brak tokenu metryk" 1 "ACOS_METRICS_TOKEN nie ustawiony" -- "FAKE_PROBE=200 ok 401 401 notoken"
expect "niezdrowy core" 1 "niezdrowy" -- FAKE_HEALTH=unhealthy
expect "brak kontenera core" 1 "nie znaleziono jednoznacznie" -- FAKE_NO_CORE=1

[ "$rc" -eq 0 ] && echo 'smoke-p0.test: OK'
exit "$rc"
