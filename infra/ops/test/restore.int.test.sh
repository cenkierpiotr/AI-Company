#!/usr/bin/env bash
# Test integracyjny backup -> restore (M0-T20). WYMAGA Dockera (pgvector/pgvector:pg17) i
# zbudowanego packages/db. Nie uruchamiać w ciszy nocnej. W CI: job integration.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
# Czas dla guardu: zostawiamy realny zegar (test sam nie startuje w ciszy nocnej).
"$HERE/../night-guard.sh"

command -v docker >/dev/null || { echo 'brak docker'; exit 1; }
IMAGE="${PG_IMAGE:-pgvector/pgvector:pg17}"
tmp=$(mktemp -d)
src="acos-t20-src-$$"
cleanup() { docker rm -f "$src" >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT

docker run -d --name "$src" -e POSTGRES_PASSWORD=test -e POSTGRES_DB=acos -p 127.0.0.1:0:5432 "$IMAGE" >/dev/null
port=$(docker port "$src" 5432/tcp | head -1 | sed 's/.*://')
# Obraz postgres najpierw startuje tymczasowy serwer inicjalizacji (pg_isready juz odpowiada), potem go zatrzymuje:
# czekamy az log potwierdzi gotowosc po raz drugi (serwer docelowy), inaczej migracje dostaja ECONNRESET.
for _ in $(seq 1 90); do
  [ "$(docker logs "$src" 2>&1 | grep -c 'database system is ready to accept connections')" -ge 2 ] \
    && docker exec "$src" pg_isready -U postgres -d acos >/dev/null 2>&1 && break
  sleep 1
done
export DATABASE_URL="postgres://postgres:test@127.0.0.1:$port/acos"

# Migracje właściwym CLI (packages/db).
( cd "$ROOT" && node packages/db/dist/cli.js >/dev/null )

# Dane testowe: osoba A żywa, osoba B zniszczona PRZED backupem, plus wpisy PII.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
INSERT INTO data_subjects (id) VALUES ('aaaaaaaa-0000-0000-0000-000000000001'), ('bbbbbbbb-0000-0000-0000-000000000002');
INSERT INTO subject_keys (subject_id, key_id, kek_id, wrapped_key) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a1a1a1a1-0000-0000-0000-000000000001', 'kek-1', decode('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899aabb', 'hex'));
INSERT INTO subject_keys (subject_id, key_id, kek_id, wrapped_key, destroyed_at) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000002', 'b2b2b2b2-0000-0000-0000-000000000002', 'kek-1', NULL, now());
INSERT INTO shred_log (subject_id, key_id, destroyed_at) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000002', 'b2b2b2b2-0000-0000-0000-000000000002', now());
INSERT INTO pii_vault (subject_id, key_id, field, ciphertext) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a1a1a1a1-0000-0000-0000-000000000001', 'email', '\x01deadbeef'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'b2b2b2b2-0000-0000-0000-000000000002', 'email', '\x01cafebabe');
SQL

age-keygen -o "$tmp/age.key" >/dev/null 2>&1
age-keygen -y "$tmp/age.key" > "$tmp/age.pub"
printf '{"kek-1":"c2VrcmV0LXRlc3Rvd3k="}\n' > "$tmp/keys.json"
mkdir -p "$tmp/out"

BACKUP_DIR="$tmp/out" KEYS_FILE="$tmp/keys.json" AGE_RECIPIENT="$(cat "$tmp/age.pub")" "$HERE/../backup.sh"

# Scenariusz "zniszczona po backupie": osoba A niszczona po zrobieniu kopii; kolejny eksport
# shred_log trafia do skumulowanego pliku, a stary dump nadal ma jej wrapped_key.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c "
  INSERT INTO shred_log (subject_id, key_id, destroyed_at) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','a1a1a1a1-0000-0000-0000-000000000001', now());"
printf 'aaaaaaaa-0000-0000-0000-000000000001\ta1a1a1a1-0000-0000-0000-000000000001\t%s\n' "$(TZ=Europe/Warsaw date -Is)" >> "$tmp/out/shred-log.tsv"

RESTORE_REPORT="$tmp/report.txt" BACKUP_DIR="$tmp/out" AGE_IDENTITY="$tmp/age.key" "$HERE/../restore-test.sh"

grep -q 'RTO' "$tmp/report.txt" || { echo 'brak pomiaru RTO w raporcie'; exit 1; }
grep -q 'shred_log zastosowany: 2' "$tmp/report.txt" || { echo 'raport: oczekiwano ponownego zastosowania 2 wpisów shred_log'; cat "$tmp/report.txt"; exit 1; }
grep -q 'liczności tabel: zgodne' "$tmp/report.txt" || { echo 'raport: liczności niezgodne'; exit 1; }

# Odtworzenie bez pliku kluczy kończy się kodem 3.
rm -f "$tmp/out"/keys-*.tar.age
if BACKUP_DIR="$tmp/out" AGE_IDENTITY="$tmp/age.key" "$HERE/../restore-test.sh" >/dev/null 2>&1; then
  echo 'restore bez kluczy powinien się nie udać'; exit 1
fi
echo 'restore.int.test: OK'
