#!/usr/bin/env bash
# Testy kreatora instalacji (install-wizard.sh) na atrapach: walidacja, --dry-run, --yes z configiem, wykrywanie brakow,
# brak echa klucza API, chmod 600, idempotencja. Bez prawdziwego Dockera, apt ani sieci.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=infra/install/test/lib.sh
. "$HERE/lib.sh"
WIZ="$INSTALL_DIR/install-wizard.sh"
fail=0
bad() { echo "BŁĄD: $*" >&2; fail=1; }

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
setup_stubs "$tmp"
# docker: dodatkowo wypisuje haslo jednorazowe admina, jak admin-cli.js.
mv "$tmp/bin/docker" "$tmp/bin/docker.base"
cat > "$tmp/bin/docker" <<STUB
#!/usr/bin/env bash
case "\$*" in
  *admin-cli.js*) echo 'bootstrap-admin: utworzono konto admin "szef" (id x).'; echo 'bootstrap-admin: haslo jednorazowe (zapisz teraz, nie bedzie powtorzone): Zx9-HASLO-TESTOWE'; echo "\$*" >> "$tmp/docker.log"; exit 0 ;;
esac
exec "$tmp/bin/docker.base" "\$@"
STUB
chmod +x "$tmp/bin/docker"
printf '#!/usr/bin/env bash\n[ -z "${CURL_FAIL:-}" ]\n' > "$tmp/bin/curl"; chmod +x "$tmp/bin/curl"
export PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/docker.log"
: > "$DOCKER_LOG"
export ACOS_MIN_DISK_GB=0 ACOS_MIN_RAM_MB=0 HEALTH_INTERVAL=0 HEALTH_TIMEOUT=0
KEY='sk-ant-TESTKEY123456789'
root="$tmp/inst"
mkdir -p "$tmp/os"
printf 'ID=ubuntu\nID_LIKE=debian\nVERSION_CODENAME=jammy\n' > "$tmp/os/ubuntu"
printf 'ID=fedora\nVERSION_CODENAME=\n' > "$tmp/os/fedora"

wiz() { bash "$WIZ" "$@"; }

# 1. Walidacja wejscia (--yes): bledne wartosci daja kod 2 i czytelny blad.
base=(INSTANCE_ROOT="$root/v" COMPANY_NAME=Test ACOS_ACCEPT_LICENSE=yes)
env "${base[@]}" INSTANCE_NAME='Zla Nazwa' APP_PORT=3300 bash "$WIZ" --yes >"$tmp/o" 2>&1; [ $? -eq 2 ] || bad 'zla nazwa instancji nie dala kodu 2'
grep -q 'INSTANCE_NAME' "$tmp/o" || bad 'brak komunikatu o nazwie'
env "${base[@]}" INSTANCE_NAME=ok APP_PORT=80 bash "$WIZ" --yes >"$tmp/o" 2>&1; [ $? -eq 2 ] || bad 'port 80 nie odrzucony'
env "${base[@]}" INSTANCE_NAME=ok APP_PORT=63600 bash "$WIZ" --yes >"$tmp/o" 2>&1; [ $? -eq 2 ] || bad 'port > 63535 nie odrzucony'
env "${base[@]}" INSTANCE_NAME=ok APP_PORT=3300 ADMIN_LOGIN='A B' bash "$WIZ" --yes >"$tmp/o" 2>&1; [ $? -eq 2 ] || bad 'zly login admina nie odrzucony'
env "${base[@]}" INSTANCE_NAME=ok APP_PORT=3300 MODULES=BANK_EXEC bash "$WIZ" --yes --dry-run >"$tmp/o" 2>&1; [ $? -eq 2 ] || bad 'modul wykonawczy BANK_EXEC nie odrzucony'
env "${base[@]}" INSTANCE_NAME=ok APP_PORT=3300 MODULES=NIEMA bash "$WIZ" --yes --dry-run >"$tmp/o" 2>&1; [ $? -eq 2 ] || bad 'nieistniejacy modul nie odrzucony'
env "${base[@]}" INSTANCE_NAME=ok APP_PORT=3300 APPROVAL_PRESET=xx bash "$WIZ" --yes --dry-run >"$tmp/o" 2>&1; [ $? -eq 2 ] || bad 'zly preset nie odrzucony'
env "${base[@]}" INSTANCE_NAME=ok APP_PORT=3300 ACOS_LLM_API_KEY="$KEY" bash "$WIZ" --yes --dry-run >"$tmp/o" 2>&1; [ $? -eq 2 ] || bad 'klucz bez modelu nie odrzucony'
bash "$WIZ" --lang xx >"$tmp/o" 2>&1; [ $? -eq 2 ] || bad '--lang xx nie odrzucony'
# Licencja: bez potwierdzenia kod 2.
env INSTANCE_ROOT="$root/v" INSTANCE_NAME=ok APP_PORT=3300 COMPANY_NAME=T bash "$WIZ" --yes >"$tmp/o" 2>&1; [ $? -eq 2 ] || bad 'brak akceptacji licencji nie dal kodu 2'
grep -q 'COMMERCIAL.md' "$tmp/o" || bad 'licencja nie pokazuje odnosnika do COMMERCIAL.md'
grep -Eq '[0-9]+ ?(zł|PLN|USD|EUR|€|\$)' "$tmp/o" && bad 'tekst licencji zawiera cene'
[ ! -e "$root/v" ] || bad 'walidacja nie powinna tworzyc katalogow'

# 2. --dry-run (interaktywny, PL): niczego nie tworzy, pokazuje plan; wersja EN.
printf 'tak\nFirma Testowa\n\n\n\n\n\n\n\n\n\n\n' | INSTANCE_ROOT="$root/dry" bash "$WIZ" --dry-run >"$tmp/o" 2>&1 || bad "dry-run PL zakonczyl sie bledem: $(tail -5 "$tmp/o")"
grep -q 'Plan instalacji' "$tmp/o" && grep -q 'niczego nie zmieniono' "$tmp/o" || bad 'dry-run PL bez planu lub zakonczenia'
grep -q 'firma-testowa' "$tmp/o" || bad 'domyslna nazwa instancji nie wynika z nazwy firmy'
[ ! -e "$root/dry" ] || bad 'dry-run utworzyl katalog instancji'
printf 'yes\nAcme\n\n\n\n\n\n\n\n\n\n\n' | INSTANCE_ROOT="$root/dry" bash "$WIZ" --dry-run --lang en >"$tmp/o" 2>&1 || bad 'dry-run EN zakonczyl sie bledem'
grep -q 'Installation plan' "$tmp/o" || bad 'brak angielskiego planu'
! grep -q "compose -p" "$DOCKER_LOG" || bad "dry-run uruchomil docker compose up"

# 3. --yes z plikiem config: pelny przeplyw na atrapach.
cfg="$tmp/instance.env"
cat > "$cfg" <<CFG
COMPANY_NAME='Firma Alfa'
INSTANCE_NAME=alfa        # komentarz
APP_PORT=3410
INSTANCE_ROOT=$root/real
ADMIN_LOGIN=szef
APPROVAL_PRESET=cautious
MODULES=HR,LEDGER
MONITORING=off
CFG
: > "$DOCKER_LOG"
ACOS_LLM_API_KEY="$KEY" ACOS_LLM_MODEL=model-test bash "$WIZ" --yes --accept-license --config "$cfg" >"$tmp/out" 2>&1; rc=$?
[ "$rc" -eq 0 ] || bad "przeplyw --yes zakonczyl sie kodem $rc: $(tail -8 "$tmp/out")"
d="$root/real/alfa"
for f in instance.env app.env compose.env .installed wizard.log; do [ -s "$d/$f" ] || bad "brak $f"; done
for f in instance.env app.env wizard.log compose.env; do [ "$(stat -c %a "$d/$f")" = 600 ] || bad "$f: prawa inne niz 600"; done
grep -q "^APP_PORT='3410'" "$d/instance.env" || bad 'instance.env bez APP_PORT'
grep -q "^APPROVAL_PRESET='cautious'" "$d/instance.env" || bad 'instance.env bez presetu'
grep -qx 'HR_ENABLED=1' "$d/app.env" && grep -qx 'LEDGER_ENABLED=1' "$d/app.env" || bad 'app.env bez wlaczonych modulow'
grep -qx 'ACOS_LLM_PROVIDER=anthropic' "$d/app.env" || bad 'app.env bez dostawcy anthropic'
grep -qx "ACOS_LLM_API_KEY=$KEY" "$d/app.env" || bad 'klucz LLM nie zapisany w app.env'
grep -qx "ACOS_LLM_ALLOW_FAKE=1" "$d/app.env" && bad 'przy kluczu nie powinno byc zgody na fake LLM'
grep -rq "$KEY" "$d/instance.env" "$d/compose.env" "$d/worker.env" 2>/dev/null && bad 'klucz wyciekl poza app.env (instance.env/compose.env/worker.env)'
grep -q "$KEY" "$tmp/out" "$d/wizard.log" "$DOCKER_LOG" && bad 'klucz API pojawil sie w wyjsciu, logu lub argumentach docker'
grep -q 'EXEC_ENABLED=1\|KSEF_WRITE_ENABLED=1' "$d/app.env" && bad 'wlaczono flage wykonawcza'
grep -q 'HASLO-TESTOWE' "$tmp/out" || bad 'haslo admina nie pokazane w podsumowaniu'
[ "$(grep -c 'HASLO-TESTOWE' "$tmp/out")" -eq 1 ] || bad 'haslo admina pokazane wiecej niz raz'
grep -q 'HASLO-TESTOWE' "$d/wizard.log" && bad 'haslo admina w logu'
grep -q 'Administrator: szef' "$tmp/out" && grep -q '/onboarding' "$tmp/out" && grep -q 'update.sh' "$tmp/out" || bad 'podsumowanie bez loginu, /onboarding lub update.sh'
grep -q 'compose -p acos-alfa' "$DOCKER_LOG" || bad 'install.sh nie zostal wywolany (brak compose acos-alfa)'

# 4. Idempotencja: ponowne uruchomienie rozpoznaje instancje, zachowuje klucz i nie nadpisuje danych.
echo 'WLASNY_WPIS=1' >> "$d/app.env"
sec_before=$(cat "$d/secrets/postgres_password")
bash "$WIZ" --yes --accept-license --config "$cfg" >"$tmp/out2" 2>&1 || bad "ponowny przebieg nie przeszedl: $(tail -5 "$tmp/out2")"
grep -q 'Wykryto już zainstalowaną instancję' "$tmp/out2" || bad 'ponowny przebieg nie rozpoznal istniejacej instancji'
grep -qx "ACOS_LLM_API_KEY=$KEY" "$d/app.env" || bad 'ponowny przebieg zgubil klucz LLM'
grep -q 'WLASNY_WPIS=1' "$d/app.env" || bad 'ponowny przebieg nadpisal app.env operatora'
[ "$(grep -c 'ACOS-WIZARD (' "$d/app.env")" -eq 1 ] || bad 'blok kreatora zdublowany w app.env'
[ "$sec_before" = "$(cat "$d/secrets/postgres_password")" ] || bad 'sekret postgres zmieniony przy ponownym uruchomieniu'
grep -q 'administrator juz istnieje\|Administrator już istniał\|HASLO-TESTOWE' "$tmp/out2" || bad 'brak informacji o adminie w drugim przebiegu'

# 5. Klucz interaktywny: bez echa (read -s), nie trafia do wyjscia ani do argumentow.
grep -q 'read -rs LLM_KEY' "$WIZ" || bad 'kreator nie uzywa read -s dla klucza'
: > "$DOCKER_LOG"
printf 'tak\nBeta Sp\nbeta\n%s\n3420\nszef\n3\n\nnie\n\n%s\nmodel-test\ntak\n' "$root" "$KEY" | bash "$WIZ" >"$tmp/out3" 2>&1 || bad "przeplyw interaktywny nie przeszedl: $(tail -8 "$tmp/out3")"
grep -q "$KEY" "$tmp/out3" "$DOCKER_LOG" && bad 'klucz wpisany interaktywnie pojawil sie w wyjsciu lub docker.log'
[ "$(stat -c %a "$root/beta/app.env")" = 600 ] && grep -qx "ACOS_LLM_API_KEY=$KEY" "$root/beta/app.env" || bad 'klucz interaktywny: app.env bez klucza lub bez chmod 600'
grep -q "^APPROVAL_PRESET='cautious'" "$root/beta/instance.env" || bad 'preset 3 nie zapisany jako cautious'

# 6. Tryb demo bez klucza: jawna zgoda na fake w app.env, ostrzezenie w podsumowaniu.
env INSTANCE_ROOT="$root/demo" INSTANCE_NAME=demo APP_PORT=3430 COMPANY_NAME=Demo ADMIN_LOGIN=szef bash "$WIZ" --yes --accept-license >"$tmp/out4" 2>&1 || bad "tryb demo nie przeszedl: $(tail -5 "$tmp/out4")"
grep -qx 'ACOS_LLM_ALLOW_FAKE=1' "$root/demo/demo/app.env" || bad 'demo bez ACOS_LLM_ALLOW_FAKE=1'
grep -q 'app.env' "$tmp/out4" || bad 'brak wskazowki o dopisaniu klucza LLM'

# 7. Wykrywanie brakow: PATH bez jq. Dry-run raportuje i pokazuje polecenia apt (Ubuntu); inny system: instrukcja reczna; bez dry-run kod 3.
mkdir -p "$tmp/rbin"
for c in bash env cat grep sed awk tr cut head tail mktemp mv cp chmod mkdir rm date sleep df id dirname sort tee openssl age-keygen age printf stat; do
  p="$(PATH="${PATH#"$tmp/bin":}" command -v "$c" 2>/dev/null)"; [ -n "$p" ] && ln -sf "$p" "$tmp/rbin/$c"
done
cp "$tmp/bin/docker" "$tmp/bin/docker.base" "$tmp/bin/curl" "$tmp/rbin/" 2>/dev/null
ln -sf "$(command -v git 2>/dev/null || echo /bin/true)" "$tmp/rbin/git"
rest="INSTANCE_ROOT=$root/miss INSTANCE_NAME=brak APP_PORT=3440 COMPANY_NAME=B ACOS_ACCEPT_LICENSE=yes"
# shellcheck disable=SC2086
env PATH="$tmp/rbin" OS_RELEASE_FILE="$tmp/os/ubuntu" $rest bash "$WIZ" --yes --dry-run >"$tmp/o" 2>&1; rc=$?
[ "$rc" -eq 0 ] || bad "dry-run z brakami: kod $rc ($(tail -3 "$tmp/o"))"
grep -q '\[BRAK\] jq' "$tmp/o" || bad 'brak jq nie wykryty'
grep -q 'apt-get install -y jq' "$tmp/o" || bad 'brak propozycji apt-get install jq'
# shellcheck disable=SC2086
env PATH="$tmp/rbin" OS_RELEASE_FILE="$tmp/os/ubuntu" $rest bash "$WIZ" --yes >"$tmp/o" 2>&1; rc=$?
[ "$rc" -eq 3 ] || bad "bez --install-deps oczekiwano kodu 3, jest $rc"
grep -q -- '--install-deps' "$tmp/o" || bad 'brak podpowiedzi o --install-deps'
# shellcheck disable=SC2086
env PATH="$tmp/rbin" OS_RELEASE_FILE="$tmp/os/fedora" $rest bash "$WIZ" --yes >"$tmp/o" 2>&1; rc=$?
[ "$rc" -eq 3 ] || bad "inny system: oczekiwano kodu 3, jest $rc"
grep -q 'docs.docker.com' "$tmp/o" && grep -q 'jq' "$tmp/o" || bad 'inny system: brak instrukcji recznej'
[ ! -e "$root/miss/brak" ] || bad 'wykrywanie brakow utworzylo katalogi'
# Komendy Dockera: klucz do pliku, bez curl|bash.
# shellcheck disable=SC1090,SC2034
( . "$INSTALL_DIR/lib/wizard-i18n.sh"; . "$INSTALL_DIR/lib/wizard-deps.sh"; MISSING_TOOLS=(docker); OS_CODENAME=jammy; DOCKER_DISTRO=ubuntu; SUDO=sudo
  deps_install_commands >"$tmp/cmds" )
grep -q 'download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc' "$tmp/cmds" || bad 'komendy Dockera: klucz nie pobierany do pliku'
grep -Eq '\| *(sudo )?(ba)?sh' "$tmp/cmds" && bad 'komendy Dockera zawieraja curl|sh'

# 8. Aplikacja nie odpowiada: kod 5 i czytelny komunikat.
env INSTANCE_ROOT="$root/hf" INSTANCE_NAME=hf APP_PORT=3450 COMPANY_NAME=H ADMIN_LOGIN=szef CURL_FAIL=1 bash "$WIZ" --yes --accept-license >"$tmp/o" 2>&1; rc=$?
[ "$rc" -eq 5 ] || bad "brak healthcheck: oczekiwano kodu 5, jest $rc"
grep -q 'nie odpowiedziała' "$tmp/o" || bad 'brak komunikatu o braku odpowiedzi'

# 9. --update wymaga istniejacej instancji; w dry-run pokazuje update.sh.
env INSTANCE_ROOT="$root/nowa" INSTANCE_NAME=nowa APP_PORT=3460 COMPANY_NAME=N ACOS_ACCEPT_LICENSE=yes bash "$WIZ" --yes --update main >"$tmp/o" 2>&1; [ $? -eq 2 ] || bad '--update bez instancji nie dal kodu 2'
env INSTANCE_ROOT="$root/real" INSTANCE_NAME=alfa APP_PORT=3410 COMPANY_NAME=A ACOS_ACCEPT_LICENSE=yes bash "$WIZ" --yes --dry-run --update v1.2.3 >"$tmp/o" 2>&1 || bad 'update dry-run zakonczyl sie bledem'
grep -q 'update.sh v1.2.3' "$tmp/o" || bad 'update dry-run bez planu update.sh'

[ "$fail" -eq 0 ] && echo 'install-wizard: OK'
exit "$fail"
