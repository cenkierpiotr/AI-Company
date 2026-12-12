#!/usr/bin/env bash
# Kreator instalacji AI Company OS: pytania -> sprawdzenie wymagan -> instance.env -> install.sh -> healthcheck -> podsumowanie.
# Nie powiela logiki install.sh (sekrety, Compose, migracje, NATS, kopie): zbiera konfiguracje i go wywoluje.
# Uzycie: bash infra/install/install-wizard.sh [--lang pl|en] [--yes] [--dry-run] [--config plik] [--accept-license] [--install-deps] [--update <ref>]
# Kody: 0 OK, 2 blad konfiguracji/walidacji/licencji, 3 brak narzedzi, 4 anulowano, 5 aplikacja nie odpowiada, inne: kod install.sh/update.sh.
# Klucz API LLM: tylko w $INSTANCE_ROOT/<nazwa>/app.env (chmod 600), nigdy w argumentach procesow, logach ani w repo.
set -euo pipefail
WIZ_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${REPO_ROOT:-$(cd "$WIZ_DIR/../.." && pwd)}"
# shellcheck source=infra/install/lib/wizard-i18n.sh
. "$WIZ_DIR/lib/wizard-i18n.sh"
# shellcheck source=infra/install/lib/wizard-deps.sh
. "$WIZ_DIR/lib/wizard-deps.sh"

LANG_UI="${WIZARD_LANG:-pl}"; YES=0; DRY=0; CONFIG=""; ACCEPT="${ACOS_ACCEPT_LICENSE:-}"; INSTALL_DEPS="${INSTALL_DEPS:-}"; UPDATE_REF=""
while [ $# -gt 0 ]; do
  case "$1" in
    --lang) LANG_UI="${2:-}"; shift 2 ;;
    --lang=*) LANG_UI="${1#*=}"; shift ;;
    --yes|-y) YES=1; shift ;;
    --dry-run) DRY=1; shift ;;
    --config) CONFIG="${2:-}"; shift 2 ;;
    --config=*) CONFIG="${1#*=}"; shift ;;
    --accept-license) ACCEPT=yes; shift ;;
    --install-deps) INSTALL_DEPS=yes; shift ;;
    --update) UPDATE_REF="${2:-}"; shift 2 ;;
    --update=*) UPDATE_REF="${1#*=}"; shift ;;
    -h|--help) msg usage; exit 0 ;;
    *) echo "install-wizard: nieznana opcja: $1" >&2; msg usage >&2; exit 2 ;;
  esac
done
case "$LANG_UI" in pl|en) ;; *) echo "install-wizard: --lang musi byc pl lub en" >&2; exit 2 ;; esac

die() { echo "install-wizard: $*" >&2; exit 2; }
INTERACTIVE=1; [ "$YES" = 1 ] && INTERACTIVE=0

# ---------- walidatory ----------
v_name() { [[ "$1" =~ ^[a-z][a-z0-9-]{1,30}$ ]]; }
v_port() { [[ "$1" =~ ^[0-9]{4,5}$ ]] && [ "$1" -ge 1024 ] && [ "$1" -le 63535 ]; }
v_admin() { [[ "$1" =~ ^[a-z0-9][a-z0-9._-]{2,63}$ ]]; }
v_company() { [[ -n "$1" && ${#1} -le 80 && ! "$1" =~ [\'\"\`\$\\] && "$1" != *$'\n'* ]]; }
v_root() { [[ "$1" =~ ^/[A-Za-z0-9._/@+-]+$ ]]; }
v_onoff() { case "$1" in on|off) return 0 ;; *) return 1 ;; esac; }
v_preset() { case "$1" in full|balanced|cautious) return 0 ;; *) return 1 ;; esac; }
v_offsite() { [ -z "$1" ] || [[ "$1" =~ ^[A-Za-z0-9_.-]+:[A-Za-z0-9_./@:+-]*$ ]]; }
v_model() { [ -z "$1" ] || [[ "$1" =~ ^[A-Za-z0-9._:/-]{1,100}$ ]]; }
v_ref() { [[ "$1" =~ ^[A-Za-z0-9._/@+-]{1,100}$ && "$1" != -* ]]; }
v_key() { [ -z "$1" ] || [[ "$1" =~ ^[A-Za-z0-9._~+/=-]{8,512}$ ]]; }

# Moduly: flagi *_ENABLED z app-defaults.env bez wykonawczych/integracyjnych (EXEC, WRITE, SEND, LIVE, KSEF, ERP_IMPORT, ACOS_).
available_modules() {
  grep -E '^[A-Z0-9_]+_ENABLED=' "$ROOT/infra/compose/app-defaults.env" 2>/dev/null | cut -d= -f1 | sed 's/_ENABLED$//' \
    | grep -Ev '(EXEC|WRITE|SEND|LIVE|KSEF|ERP_IMPORT|^ACOS|DISCLOSURE|WEBHOOKS|WORKFLOW)' | sort -u
}
v_modules() { # lista po przecinku, kazdy element na liscie dostepnych
  local m avail; [ -z "$1" ] && return 0
  avail="$(available_modules)"
  IFS=, read -ra _ms <<< "$1"
  for m in "${_ms[@]}"; do grep -qx "$m" <<< "$avail" || return 1; done
}

# ---------- konfiguracja z pliku (parser z biala lista, nie source) ----------
CFG_KEYS=" COMPANY_NAME INSTANCE_NAME APP_PORT INSTANCE_ROOT ADMIN_LOGIN APPROVAL_PRESET MODULES MONITORING OFFSITE_REMOTE ACOS_LLM_API_KEY ACOS_LLM_MODEL KEK_RECIPIENTS INSTALL_TIMERS TZ "
load_cfg_file() { # load_cfg_file <plik> : ustawia tylko zmienne jeszcze nieustawione (env wygrywa)
  local f="$1" line k v
  [ -r "$f" ] || die "nie mozna odczytac pliku konfiguracji: $f"
  while IFS= read -r line || [ -n "$line" ]; do
    [[ "$line" =~ ^[[:space:]]*([A-Z][A-Z0-9_]*)=(.*)$ ]] || continue
    k="${BASH_REMATCH[1]}"; v="${BASH_REMATCH[2]}"
    case "$CFG_KEYS" in *" $k "*) ;; *) continue ;; esac
    if [[ "$v" =~ ^\'([^\']*)\'[[:space:]]*(#.*)?$ ]]; then v="${BASH_REMATCH[1]}"
    elif [[ "$v" =~ ^\"([^\"]*)\"[[:space:]]*(#.*)?$ ]]; then v="${BASH_REMATCH[1]}"
    else v="${v%%[[:space:]]#*}"; v="${v%"${v##*[![:space:]]}"}"; fi
    [ -n "${!k+x}" ] || printf -v "$k" '%s' "$v"
  done < "$f"
}

# ---------- pytania ----------
ask() { # ask <VAR> <klucz-pytania> <domyslna> <walidator>
  local var="$1" q="$2" def="$3" val chk="$4" cur="${!1:-}"
  [ -n "$cur" ] && def="$cur"
  if [ "$INTERACTIVE" = 0 ]; then
    val="${cur:-$def}"
    "$chk" "$val" || die "$(msg bad_value "$var" "$val")"
    printf -v "$var" '%s' "$val"; return 0
  fi
  while :; do
    printf '%s [%s]: ' "$(msgs "$q")" "$def" >&2
    IFS= read -r val || die "$(msg eof)"
    val="${val:-$def}"
    if "$chk" "$val"; then printf -v "$var" '%s' "$val"; return 0; fi
    msg bad_value "$var" "$val" >&2
  done
}
yesno() { # yesno <klucz> <domyslnie tak|nie> -> 0 dla tak
  local ans
  while :; do
    printf '%s [%s]: ' "$(msgs "$1")" "$2" >&2
    IFS= read -r ans || die "$(msg eof)"
    ans="${ans:-$2}"
    case "${ans,,}" in tak|t|yes|y) return 0 ;; nie|n|no) return 1 ;; esac
  done
}
slugify() {
  local s="${1,,}" pair
  for pair in ą:a ć:c ę:e ł:l ń:n ó:o ś:s ź:z ż:z Ą:a Ć:c Ę:e Ł:l Ń:n Ó:o Ś:s Ź:z Ż:z; do s="${s//${pair%%:*}/${pair##*:}}"; done
  s="$(printf '%s' "$s" | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//')"
  [[ "$s" =~ ^[a-z] ]] || s="firma-$s"
  s="${s:0:30}"; s="${s%-}"; [ "${#s}" -ge 2 ] || s="firma"
  printf '%s' "$s"
}
modules_prompt() {
  [ "$INTERACTIVE" = 1 ] || { v_modules "${MODULES:-}" || die "$(msg bad_value MODULES "${MODULES:-}")"; return 0; }
  local val
  while :; do
    printf '%s [%s]: ' "$(msgs q_modules)" "${MODULES:-}" >&2
    IFS= read -r val || die "$(msg eof)"
    if [ "$val" = '?' ]; then msg mods_list "$(available_modules | tr '\n' ' ')" >&2; continue; fi
    val="${val:-${MODULES:-}}"; val="${val// /}"; val="${val^^}"
    if v_modules "$val"; then MODULES="$val"; return 0; fi
    msg bad_value MODULES "$val" >&2
  done
}
preset_prompt() {
  [ "$INTERACTIVE" = 1 ] || { v_preset "${APPROVAL_PRESET:-full}" || die "$(msg bad_value APPROVAL_PRESET "${APPROVAL_PRESET:-}")"; APPROVAL_PRESET="${APPROVAL_PRESET:-full}"; return 0; }
  local val cur="${APPROVAL_PRESET:-full}" d=1
  case "$cur" in balanced) d=2 ;; cautious) d=3 ;; esac
  while :; do
    printf '%s [%s]: ' "$(msgs q_preset)" "$d" >&2
    IFS= read -r val || die "$(msg eof)"
    val="${val:-$d}"
    case "$val" in 1|full) APPROVAL_PRESET=full; break ;; 2|balanced) APPROVAL_PRESET=balanced; break ;; 3|cautious) APPROVAL_PRESET=cautious; break ;; esac
  done
  msg preset_note >&2
}

# ---------- licencja ----------
license_gate() {
  msg lic_text
  if [ "$INTERACTIVE" = 0 ]; then
    case "${ACCEPT,,}" in yes|tak|1|true) ;; *) msg lic_no >&2; exit 2 ;; esac
    return 0
  fi
  local ans; printf '%s: ' "$(msgs lic_ask)" >&2
  IFS= read -r ans || die "$(msg eof)"
  case "${ans,,}" in tak|yes) ;; *) msg lic_no >&2; exit 2 ;; esac
}

# ---------- start ----------
msg title; msg intro
[ "$DRY" = 1 ] && msg dry
license_gate

[ -z "$CONFIG" ] || load_cfg_file "$CONFIG"
default_root="/srv/acos"; { [ "$(id -u)" = 0 ] || [ -w /srv ]; } || default_root="$HOME/acos"
INSTANCE_ROOT="${INSTANCE_ROOT:-$default_root}"
ask COMPANY_NAME q_company "Moja Firma" v_company
ask INSTANCE_NAME q_name "$(slugify "$COMPANY_NAME")" v_name
ask INSTANCE_ROOT q_root "$INSTANCE_ROOT" v_root
DIR="$INSTANCE_ROOT/$INSTANCE_NAME"

# Istniejaca instancja: nic nie nadpisujemy, wartosci z jej instance.env sa domyslnymi odpowiedziami.
EXISTING_INSTANCE=0; MODE=install
if [ -f "$DIR/.installed" ] || [ -f "$DIR/compose.env" ]; then
  EXISTING_INSTANCE=1; MODE=repair
  msg existing "$INSTANCE_NAME" "$DIR"
  [ -f "$DIR/instance.env" ] && [ -z "$CONFIG" ] && load_cfg_file "$DIR/instance.env"
  if [ "$INTERACTIVE" = 1 ]; then
    while :; do
      printf '%s [1]: ' "$(msgs q_mode)" >&2
      IFS= read -r a || die "$(msg eof)"
      case "${a:-1}" in 1) MODE=repair; break ;; 2) MODE=update; break ;; 3) msg cancelled; exit 4 ;; esac
    done
  elif [ -n "$UPDATE_REF" ]; then MODE=update; fi
elif [ -n "$UPDATE_REF" ]; then
  die "--update wymaga istniejacej instancji ($DIR nie istnieje)"
fi

if [ "$MODE" = update ]; then
  if [ -z "$UPDATE_REF" ]; then
    UPDATE_REF="$(git -C "$ROOT" symbolic-ref --short -q HEAD 2>/dev/null || echo HEAD)"
    [ "$INTERACTIVE" = 1 ] && { UPDATE_REF_IN=""; ask UPDATE_REF_IN q_ref "$UPDATE_REF" v_ref; UPDATE_REF="$UPDATE_REF_IN"; }
  fi
  v_ref "$UPDATE_REF" || die "$(msg bad_value ref "$UPDATE_REF")"
  ask APP_PORT q_port 3100 v_port
else
  ask APP_PORT q_port 3100 v_port
  ask ADMIN_LOGIN q_admin admin v_admin
  preset_prompt
  modules_prompt
  if [ "$INTERACTIVE" = 1 ]; then
    d=nie; [ "${MONITORING:-off}" = on ] && d=tak
    if yesno q_monitoring "$d"; then MONITORING=on; else MONITORING=off; fi
  fi
  MONITORING="${MONITORING:-off}"; v_onoff "$MONITORING" || die "$(msg bad_value MONITORING "$MONITORING")"
  ask OFFSITE_REMOTE q_offsite "" v_offsite

  # Klucz LLM: bez echa; w trybie --yes z env (ACOS_LLM_API_KEY) albo pliku (LLM_API_KEY_FILE).
  LLM_KEY="${ACOS_LLM_API_KEY:-}"
  if [ -z "$LLM_KEY" ] && [ -n "${LLM_API_KEY_FILE:-}" ]; then
    [ -r "$LLM_API_KEY_FILE" ] || die "LLM_API_KEY_FILE nie istnieje lub brak dostepu"
    LLM_KEY="$(head -n1 "$LLM_API_KEY_FILE" | tr -d '[:space:]')"
  fi
  if [ "$INTERACTIVE" = 1 ] && [ "$DRY" = 0 ] && [ -z "$LLM_KEY" ]; then
    printf '%s: ' "$(msgs q_key)" >&2
    IFS= read -rs LLM_KEY || { echo >&2; die "$(msg eof)"; }
    echo >&2
  fi
  unset ACOS_LLM_API_KEY
  v_key "$LLM_KEY" || die "klucz API ma niepoprawny format (znaki spoza dozwolonego zestawu)"
  if [ -n "$LLM_KEY" ]; then
    ask ACOS_LLM_MODEL q_model "" v_model
    [ -n "$ACOS_LLM_MODEL" ] || die "podaj model LLM (ACOS_LLM_MODEL) razem z kluczem API"
  else
    msg demo_warn
  fi
fi

# ---------- wymagania ----------
if have sudo && [ "$(id -u)" != 0 ]; then SUDO=sudo; else SUDO=""; fi
detect_os
check_deps
if [ "${#MISSING_TOOLS[@]}" -gt 0 ]; then
  msg dep_fix_head "${MISSING_TOOLS[*]}"
  if [ "$DEBIAN_FAMILY" != 1 ]; then
    [ "$DRY" = 1 ] || { msg dep_manual "${MISSING_TOOLS[*]}" >&2; exit 3; }
    msg dep_manual "${MISSING_TOOLS[*]}"
  else
    msg dep_offer
    deps_install_commands | sed 's/^/    /'
    if [ "$DRY" = 1 ]; then msg dep_dry
    else
      go=0
      if [ "$INTERACTIVE" = 1 ]; then yesno dep_ask nie && go=1
      elif [ "${INSTALL_DEPS,,}" = yes ]; then go=1
      else msg dep_yes_hint >&2; fi
      [ "$go" = 1 ] || { msg dep_declined >&2; exit 3; }
      while IFS= read -r c; do
        bash -c "$c" || { echo "install-wizard: polecenie nie powiodlo sie: $c" >&2; exit 3; }
      done < <(deps_install_commands)
      MISSING_TOOLS=(); check_deps >/dev/null
      [ "${#MISSING_TOOLS[@]}" -eq 0 ] || { msg dep_declined >&2; exit 3; }
    fi
  fi
fi
if [ "$DEPS_PROBLEMS" -gt 0 ] && [ "$DRY" = 0 ]; then
  if [ "$INTERACTIVE" = 1 ]; then yesno confirm_go nie || { msg cancelled; exit 4; }
  else die "wymagania nie spelnione (patrz wyzej); popraw i uruchom ponownie"; fi
fi

# ---------- plan ----------
LOG="$DIR/wizard.log"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:$APP_PORT/healthz}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"; HEALTH_INTERVAL="${HEALTH_INTERVAL:-3}"
msg plan_head
if [ "$MODE" = update ]; then
  msg plan_line "update.sh $UPDATE_REF ($INSTANCE_NAME, $DIR)"
else
  msg plan_line "$MODE: $INSTANCE_NAME, port $APP_PORT (+$((APP_PORT + 2000)) baza), $DIR"
  msg plan_line "instance.env, app.env (chmod 600), install.sh"
  msg plan_line "admin: $ADMIN_LOGIN, preset: $APPROVAL_PRESET, moduly: ${MODULES:-brak}, monitoring: $MONITORING, offsite: ${OFFSITE_REMOTE:-brak}"
  msg plan_line "LLM: $([ -n "${LLM_KEY:-}" ] && echo "klucz podany (${ACOS_LLM_MODEL})" || echo "tryb demonstracyjny")"
fi
msg plan_line "healthcheck: $HEALTH_URL (do ${HEALTH_TIMEOUT}s)"
msg safety
if [ "$DRY" = 1 ]; then msg dry_end; exit 0; fi
if [ "$INTERACTIVE" = 1 ]; then yesno confirm_go tak || { msg cancelled; exit 4; }; fi

# ---------- zapis konfiguracji ----------
umask 077
mkdir -p "$DIR"; chmod 700 "$DIR"
: >> "$LOG"; chmod 600 "$LOG"
q() { printf "'%s'" "$1"; }
if [ "$MODE" != update ]; then
  {
    echo "# Konfiguracja instancji (kreator instalacji). Bez sekretow; klucz LLM jest tylko w app.env."
    echo "COMPANY_NAME=$(q "$COMPANY_NAME")"
    echo "INSTANCE_NAME=$(q "$INSTANCE_NAME")"
    echo "APP_PORT=$(q "$APP_PORT")"
    echo "INSTANCE_ROOT=$(q "$INSTANCE_ROOT")"
    echo "ADMIN_LOGIN=$(q "$ADMIN_LOGIN")"
    echo "APPROVAL_PRESET=$(q "$APPROVAL_PRESET")"
    echo "MODULES=$(q "${MODULES:-}")"
    echo "MONITORING=$(q "$MONITORING")"
    echo "OFFSITE_REMOTE=$(q "${OFFSITE_REMOTE:-}")"
    echo "INSTALL_TIMERS=$(q "${INSTALL_TIMERS:-auto}")"
  } > "$DIR/instance.env.new"
  chmod 600 "$DIR/instance.env.new"; mv -f "$DIR/instance.env.new" "$DIR/instance.env"

  # app.env: szablon (jak w install.sh) + blok kreatora odtwarzany przy kazdym uruchomieniu. install.sh nie nadpisuje istniejacego app.env.
  APPENV="$DIR/app.env"
  [ -f "$APPENV" ] || { cp "$ROOT/infra/compose/app.env.example" "$APPENV"; }
  chmod 600 "$APPENV"
  WB="# >>> ACOS-WIZARD (kreator odtwarza ten blok; wlasne wpisy dodawaj powyzej) >>>"; WE="# <<< ACOS-WIZARD <<<"
  # Ponowne uruchomienie bez nowego klucza zachowuje klucz z poprzedniego bloku kreatora.
  OLD_LLM="$(awk -v b="$WB" -v e="$WE" '$0==b{s=1;next} $0==e{s=0;next} s{print}' "$APPENV" | grep -E '^ACOS_LLM_(PROVIDER|MODEL|API_KEY)=' || true)"
  awk -v b="$WB" -v e="$WE" '$0==b{s=1;next} $0==e{s=0;next} !s{print}' "$APPENV" > "$APPENV.new"
  {
    echo "$WB"
    if [ -n "${LLM_KEY:-}" ]; then
      echo "ACOS_LLM_PROVIDER=anthropic"
      echo "ACOS_LLM_MODEL=$ACOS_LLM_MODEL"
      echo "ACOS_LLM_API_KEY=$LLM_KEY"
    elif grep -Eq '^ACOS_LLM_API_KEY=.+' <<< "$OLD_LLM"; then
      printf '%s\n' "$OLD_LLM"
    elif ! grep -Eq '^ACOS_LLM_API_KEY=.+' "$APPENV.new" || ! grep -Eq '^ACOS_LLM_PROVIDER=(anthropic|openai-compatible)' "$APPENV.new"; then
      echo "ACOS_LLM_ALLOW_FAKE=1"
    fi
    for m in $(tr ',' ' ' <<< "${MODULES:-}"); do echo "${m}_ENABLED=1"; done
    echo "$WE"
  } >> "$APPENV.new"
  chmod 600 "$APPENV.new"; mv -f "$APPENV.new" "$APPENV"
  unset LLM_KEY
fi

# ---------- instalacja / aktualizacja ----------
PWFILE="$(mktemp)"; chmod 600 "$PWFILE"
trap 'rm -f "$PWFILE"' EXIT
run_logged() { # wypisuje i loguje wyjscie, ale linie z haslem jednorazowym zapisuje tylko do $PWFILE
  local rc
  set +e
  "$@" 2>&1 | while IFS= read -r l; do
    if [[ "$l" == *"haslo jednorazowe"* ]]; then printf '%s\n' "${l##*: }" > "$PWFILE"; l="bootstrap-admin: haslo jednorazowe: (ukryte, pokaze je podsumowanie)"; fi
    printf '%s\n' "$l"; printf '%s\n' "$l" >> "$LOG"
  done
  rc="${PIPESTATUS[0]}"
  set -e
  return "$rc"
}
rc=0
if [ "$MODE" = update ]; then
  msg updating "$UPDATE_REF"
  run_logged env INSTANCE_NAME="$INSTANCE_NAME" INSTANCE_ROOT="$INSTANCE_ROOT" REPO_ROOT="$ROOT" bash "$WIZ_DIR/update.sh" "$UPDATE_REF" || rc=$?
else
  msg installing
  ENVV=(INSTANCE_NAME="$INSTANCE_NAME" APP_PORT="$APP_PORT" INSTANCE_ROOT="$INSTANCE_ROOT" MONITORING="$MONITORING"
        INSTALL_TIMERS="${INSTALL_TIMERS:-auto}" ADMIN_LOGIN="$ADMIN_LOGIN" REPO_ROOT="$ROOT")
  [ -z "${OFFSITE_REMOTE:-}" ] || ENVV+=(OFFSITE_REMOTE="$OFFSITE_REMOTE")
  [ -z "${KEK_RECIPIENTS:-}" ] || ENVV+=(KEK_RECIPIENTS="$KEK_RECIPIENTS")
  [ -z "${TZ:-}" ] || ENVV+=(TZ="$TZ")
  run_logged env "${ENVV[@]}" bash "$WIZ_DIR/install.sh" || rc=$?
fi
[ "$rc" -eq 0 ] || { msg install_fail "$rc" "$LOG" >&2; exit "$rc"; }

# ---------- healthcheck ----------
msg health_wait "$HEALTH_TIMEOUT" "$HEALTH_URL"
healthy=0; waited=0
while :; do
  if curl -fsS -m 5 -o /dev/null "$HEALTH_URL" 2>/dev/null; then healthy=1; break; fi
  [ "$waited" -ge "$HEALTH_TIMEOUT" ] && break
  sleep "$HEALTH_INTERVAL"; waited=$((waited + HEALTH_INTERVAL))
done
if [ "$healthy" = 1 ]; then msg health_ok; else msg health_fail "$HEALTH_TIMEOUT" "$INSTANCE_NAME" "http://127.0.0.1:$APP_PORT" >&2; fi

# ---------- podsumowanie ----------
echo
msg done_head "$INSTANCE_NAME"
msg done_addr "http://127.0.0.1:$APP_PORT"
msg done_remote
if [ "$MODE" != update ]; then
  msg done_admin "$ADMIN_LOGIN"
  if [ -s "$PWFILE" ]; then msg done_pw "$(cat "$PWFILE")"; else msg done_admin_exists; fi
fi
rm -f "$PWFILE"
msg done_next
msg done_n1 "${APPROVAL_PRESET:-full}"
msg done_n2 "$DIR" "$ROOT"
msg done_n3 "$INSTANCE_NAME" "$INSTANCE_ROOT" "$ROOT"
msg done_n4 "$LOG"
if [ "$MODE" != update ] && ! grep -Eq '^ACOS_LLM_API_KEY=.+' "$DIR/app.env" 2>/dev/null; then msg done_llm "$DIR"; fi
[ "$healthy" = 1 ] || exit 5
exit 0
