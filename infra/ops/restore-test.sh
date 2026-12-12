#!/usr/bin/env bash
# Test odtwarzania (M0-T20): świeży kontener Postgres, pg_restore, ponowne zastosowanie shred_log,
# porównanie liczności, weryfikacja łańcucha audytu, pomiar RTO. NIESPRAWDZONE bez Dockera w tym środowisku.
# Zmienne: BACKUP_DIR (wymagane), AGE_IDENTITY (plik klucza PRYWATNEGO age, wymagane),
#   DUMP_DATE (domyślnie najnowsza kopia), RESTORE_REPORT (plik raportu), RTO_SECONDS (14400),
#   PG_IMAGE, REQUIRE_AUDIT_VERIFY=1 (brak verify.js to błąd; domyślnie ostrzeżenie do czasu M0-T22).
# Kody: 0 OK, 2 konfiguracja, 3 brak pliku kluczy, 4 suma kontrolna, 5 niezgodność po odtworzeniu,
#   6 przekroczone RTO, 9 podpis/manifest kopii niezgodny (BACKUP_SIGN_PUB), 75 cisza nocna.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

"$HERE/night-guard.sh" || exit $?
start_s=$(date +%s)

# shellcheck source=lib-backup-keys.sh
. "$HERE/lib-backup-keys.sh"
[ -n "$(identity_for keys)" ] || { echo "restore-test: brak AGE_IDENTITY (lub AGE_IDENTITY_KEYS)" >&2; exit 2; }
for v in BACKUP_DIR; do
  [ -n "${!v:-}" ] || { echo "restore-test: brak wymaganej zmiennej $v" >&2; exit 2; }
done

if [ -n "${DUMP_DATE:-}" ]; then
  D="$DUMP_DATE"
else
  latest=$(find "$BACKUP_DIR" -maxdepth 1 -name 'db-*.dump' | sort | tail -1)
  [ -n "$latest" ] || { echo "restore-test: brak db-*.dump w $BACKUP_DIR" >&2; exit 2; }
  D=$(basename "$latest" .dump); D=${D#db-}
fi

# 1) Plik kluczy: bez niego odtworzenie nie ma sensu (DEK są nieodczytelne bez KEK).
KEYS="$BACKUP_DIR/keys-$D.tar.age"
if [ ! -s "$KEYS" ]; then
  echo "restore-test: brak pliku kluczy (archiwum $KEYS). Co zrobić: odtwórz archiwum keys-$D.tar.age z kopii offline albo wskaż inną datę (DUMP_DATE). Bez KEK dane PII są nieodczytelne." >&2
  exit 3
fi

# 2) Sumy kontrolne.
for f in "db-$D.dump" "keys-$D.tar.age"; do
  if ! ( cd "$BACKUP_DIR" && sha256sum -c "$f.sha256" >/dev/null 2>&1 ); then
    echo "restore-test: suma kontrolna nie zgadza się dla $f. Kopia uszkodzona, użyj poprzedniej." >&2
    exit 4
  fi
done

# 3) Archiwum kluczy musi się odszyfrować i zawierać plik kluczy.
manifest_verify "$BACKUP_DIR" "$D" || exit $?
age -d -i "$(identity_for keys)" "$KEYS" | tar -tf - | grep -q '^keys/.' \
  || { echo "restore-test: archiwum kluczy nie odszyfrowuje się podana tozsamoscia age lub jest puste" >&2; exit 3; }

command -v docker >/dev/null || { echo "restore-test: brak docker (wymagany do świeżego kontenera)" >&2; exit 2; }

IMAGE="${PG_IMAGE:-pgvector/pgvector:pg17}"
name="acos-restore-test-$$"
tmp=$(mktemp -d)
cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT

docker run -d --name "$name" -e POSTGRES_PASSWORD=restore -e POSTGRES_DB=restore_test -p 127.0.0.1:0:5432 "$IMAGE" >/dev/null
# Obraz postgres startuje najpierw tymczasowy serwer inicjalizacji: czekamy na drugi komunikat gotowosci w logu.
for _ in $(seq 1 90); do
  [ "$(docker logs "$name" 2>&1 | grep -c 'database system is ready to accept connections')" -ge 2 ] \
    && docker exec "$name" pg_isready -U postgres -d restore_test >/dev/null 2>&1 && break
  sleep 1
done
dexec() { docker exec -i "$name" "$@"; }
psqlr() { dexec psql -U postgres -d restore_test -v ON_ERROR_STOP=1 -q "$@"; }

# 4) Odtworzenie Z uprawnieniami (dump bez --no-acl). Role z GRANT-ow musza istniec: tworzymy puste app_rw.
# Role wykrywamy z samego dumpu (GRANT ... TO r, ALTER DEFAULT PRIVILEGES FOR ROLE r, REVOKE ... FROM r), bo baza uzywa wielu rol
# (app_rw, app_worker, audit_writer, acos_ai_*, wlasciciel instancji); tworzymy je jako NOLOGIN. app_rw zawsze.
roles="$( { echo app_rw; dexec pg_restore -f - < "$BACKUP_DIR/db-$D.dump" 2>/dev/null \
  | grep -E '^(GRANT|REVOKE|ALTER DEFAULT PRIVILEGES)' \
  | grep -oE '(TO|FROM|FOR ROLE|IN SCHEMA [a-z_]+ GRANT [A-Z, ]+ ON [A-Z]+ TO) +"?[a-zA-Z_][a-zA-Z0-9_]*"?' \
  | awk '{print $NF}' | tr -d '"'; } | grep -vxiE 'public|postgres|schema|tables|sequences|functions|types|current_user|session_user' | sort -u )"
for r in $roles; do
  psqlr -c "DO \$\$ BEGIN CREATE ROLE \"$r\" NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END \$\$;" >/dev/null
done
dexec pg_restore --clean --if-exists --no-owner -U postgres -d restore_test < "$BACKUP_DIR/db-$D.dump"

# 5) Ponowne zastosowanie shred_log: wpisy z dumpu + skumulowany plik z backupów.
{
  echo "CREATE TEMP TABLE shred_import (subject_id uuid, key_id uuid, destroyed_at timestamptz);"
  if [ -s "$BACKUP_DIR/shred-log.tsv" ]; then
    echo "COPY shred_import FROM STDIN;"
    cat "$BACKUP_DIR/shred-log.tsv"
    echo '\.'
  fi
  cat "$HERE/sql/reapply-shred.sql"
} > "$tmp/reapply.sql"
shred_total=$(psqlr -At < "$tmp/reapply.sql" | tail -1)

# Po zastosowaniu żadna osoba z shred_log nie może mieć czytelnego klucza.
leak=$(psqlr -At -c "SELECT count(*) FROM subject_keys k JOIN shred_log s USING (subject_id, key_id) WHERE k.wrapped_key IS NOT NULL")
if [ "$leak" != "0" ]; then
  echo "restore-test: $leak zniszczonych osób nadal ma wrapped_key po odtworzeniu" >&2
  exit 5
fi

# 6) Liczności tabel względem manifestu kopii (shred_log może urosnąć o wpisy z pliku skumulowanego).
actual="$tmp/actual.tsv"
psqlr -AtF $'\t' -c "
  SELECT table_name,
         (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint
  FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1" > "$actual"
if diff <(grep -v '^shred_log' "$BACKUP_DIR/counts-$D.tsv") <(grep -v '^shred_log' "$actual") >/dev/null; then
  counts_state='zgodne'
else
  echo "restore-test: liczności tabel różnią się od manifestu counts-$D.tsv" >&2
  diff <(grep -v '^shred_log' "$BACKUP_DIR/counts-$D.tsv") <(grep -v '^shred_log' "$actual") >&2 || true
  exit 5
fi

# 6a) Uprawnienia tabel (relacl) musza zgadzac sie z manifestem acl-*.tsv (kopie sprzed zmiany nie maja manifestu: tylko informacja).
acl_state='brak manifestu (kopia sprzed zmiany)'
if [ -s "$BACKUP_DIR/acl-$D.tsv" ]; then
  psqlr -AtF $'\t' -c "
    SELECT c.relname, coalesce(c.relacl::text, '')
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1" > "$tmp/acl-actual.tsv"
  # Odtworzenie idzie z --no-owner, wiec wlasciciel tabel to postgres; w manifescie jest wlasciciel instancji (z OWNER TO w dumpie).
  owner="$(dexec pg_restore -f - < "$BACKUP_DIR/db-$D.dump" 2>/dev/null | grep -m1 -oE 'OWNER TO +"?[a-zA-Z_][a-zA-Z0-9_]*' | awk '{print $NF}' | tr -d '"' || true)"
  # Dump bez OWNER TO (np. --no-owner): wlasciciela wnioskujemy z manifestu (wpis pelnych praw wlasciciela `rola=arwdDxtm/rola`).
  if [ -z "$owner" ]; then
    owner="$(awk -F'[{,}\t]' '{for(i=1;i<=NF;i++){n=split($i,a,"="); if(n==2){split(a[2],b,"/"); if(b[1]=="arwdDxtm" && b[2]==a[1]){print a[1]; exit}}}}' "$BACKUP_DIR/acl-$D.tsv" 2>/dev/null || true)"
  fi
  if [ -n "$owner" ] && [ "$owner" != postgres ]; then
    sed -E "s/(^|[{,\t])$owner=/\1postgres=/; s#/$owner([,}])#/postgres\1#g" "$BACKUP_DIR/acl-$D.tsv" > "$tmp/acl-expected.tsv"
  else
    cp "$BACKUP_DIR/acl-$D.tsv" "$tmp/acl-expected.tsv"
  fi
  # ACL zawierajaca wylacznie domyslne uprawnienia wlasciciela rowna sie NULL (semantycznie to samo).
  sed -i -E 's/\t\{postgres=arwdDxtm\/postgres\}$/\t/' "$tmp/acl-expected.tsv" "$tmp/acl-actual.tsv"
  if ! diff "$tmp/acl-expected.tsv" "$tmp/acl-actual.tsv" >/dev/null; then
    echo "restore-test: uprawnienia tabel po odtworzeniu roznia sie od manifestu acl-$D.tsv (utrata GRANT/REVOKE)" >&2
    diff "$tmp/acl-expected.tsv" "$tmp/acl-actual.tsv" >&2 || true
    exit 5
  fi
  acl_state='zgodne'
fi

# 6b) Bloby (M5-T01): jesli kopia zawiera lustro bucketu, kazdy obiekt musi zgadzac sie z manifestem sum,
# a kazdy niezniszczony wiersz blobs musi miec obiekt (sumy jawnej tresci sprawdza BlobStore.get: INTEGRITY_FAILED).
blobs_state='brak w kopii (backup bez MINIO_ALIAS)'
if [ -d "$BACKUP_DIR/blobs-$D" ]; then
  # Pusty manifest (rejestr blobs pusty) nie ma wierszy do sprawdzenia; sha256sum -c zwrocilby wtedy blad formatu.
  if [ -s "$BACKUP_DIR/blobs-$D.sha256" ] && ! ( cd "$BACKUP_DIR/blobs-$D" && sha256sum -c --quiet "$BACKUP_DIR/blobs-$D.sha256" >/dev/null 2>&1 ); then
    echo "restore-test: suma kontrolna obiektu w blobs-$D nie zgadza się z manifestem. Kopia blobów uszkodzona, użyj poprzedniej." >&2
    exit 4
  fi
  missing=0
  while IFS=$'\t' read -r bkey _; do
    [ -n "$bkey" ] || continue
    shredded=$(psqlr -At -c "SELECT shredded FROM blobs WHERE key = '${bkey//\'/\'\'}'")
    [ "$shredded" = "t" ] && continue
    if [ ! -f "$BACKUP_DIR/blobs-$D/$bkey" ]; then
      echo "restore-test: brak obiektu $bkey w lustrze blobów (wiersz blobs istnieje)" >&2
      missing=$((missing + 1))
    fi
  done < "$BACKUP_DIR/blobs-$D.tsv"
  if [ "$missing" -gt 0 ]; then
    echo "restore-test: $missing blobów z rejestru nie ma w kopii" >&2
    exit 5
  fi
  blobs_state="zgodne ($(wc -l < "$BACKUP_DIR/blobs-$D.sha256") obiektów)"
fi

# 7) Próbka PII: wiersz w pii_vault istnieje i ma niepusty szyfrogram (odszyfrowanie robi test aplikacyjny T08).
pii_ok=$(psqlr -At -c "SELECT count(*) FROM pii_vault WHERE length(ciphertext) > 0")

# 8) Weryfikacja łańcucha audytu (po M0-T22 istnieje apps/core/dist/audit/verify.js).
verify_js="$ROOT/apps/core/dist/audit/verify.js"
if [ -f "$verify_js" ]; then
  host_port=$(docker port "$name" 5432/tcp 2>/dev/null | head -1 | sed 's/.*://' || true)
  if [ -z "$host_port" ]; then
    echo "restore-test: kontener bez opublikowanego portu; uruchom verify.js ręcznie na odtworzonej bazie" >&2
    audit_state='nieuruchomione (brak portu)'
    [ "${REQUIRE_AUDIT_VERIFY:-0}" = 1 ] && exit 5
  else
    DATABASE_URL="postgres://postgres:restore@127.0.0.1:$host_port/restore_test" node "$verify_js" \
      || { echo "restore-test: weryfikacja łańcucha audytu NIE przeszła" >&2; exit 5; }
    audit_state='zgodny'
  fi
elif [ "${REQUIRE_AUDIT_VERIFY:-0}" = 1 ]; then
  echo "restore-test: brak $verify_js, a REQUIRE_AUDIT_VERIFY=1" >&2
  exit 5
else
  echo "restore-test: UWAGA, brak $verify_js (M0-T22), weryfikacja audytu pominięta" >&2
  audit_state='pominięta (czeka na M0-T22)'
fi

# 9) RTO.
elapsed=$(( $(date +%s) - start_s ))
rto_limit="${RTO_SECONDS:-14400}"
report="${RESTORE_REPORT:-}"  # pusty = stdout (open(/dev/stdout) nie dziala, gdy stdout to gniazdo journala systemd)
{
  echo "restore-test dla kopii $D"
  echo "liczności tabel: $counts_state"
  echo "shred_log zastosowany: $shred_total"
  echo "próbka PII (wiersze z szyfrogramem): $pii_ok"
  echo "uprawnienia tabel (ACL): $acl_state"
  echo "bloby (M5-T01): $blobs_state"
  echo "łańcuch audytu: $audit_state"
  echo "RTO zmierzone: ${elapsed}s (limit ${rto_limit}s)"
} | if [ -n "$report" ]; then cat > "$report"; else cat; fi
if [ "$elapsed" -gt "$rto_limit" ]; then
  echo "restore-test: przekroczono RTO (${elapsed}s > ${rto_limit}s)" >&2
  exit 6
fi
echo "restore-test: OK"
