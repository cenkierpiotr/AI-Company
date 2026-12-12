#!/usr/bin/env bash
# Wspólne pomocniki testów ops: atrapy pg_dump/psql w PATH oraz klucz age.
# shellcheck shell=bash

# Czas dozwolony (południe w Warszawie), żeby testy nie zależały od pory dnia.
export NIGHT_GUARD_NOW_EPOCH
NIGHT_GUARD_NOW_EPOCH="$(TZ=UTC date -d '2026-12-01 11:00:00' +%s)"

setup_stubs() {
  local dir="$1"
  mkdir -p "$dir/bin"
  cat > "$dir/bin/pg_dump" <<'STUB'
#!/usr/bin/env bash
out=""
while [ $# -gt 0 ]; do case "$1" in -f) out="$2"; shift 2;; *) shift;; esac; done
printf 'PGDMP-stub\n' > "$out"
STUB
  cat > "$dir/bin/psql" <<'STUB'
#!/usr/bin/env bash
# Zapytanie o liczności tabel => stałe wiersze; zapytanie o shred_log => dwa wpisy.
case "$*" in
  *relacl*) printf 'pii_vault\t{app_rw=arwd/acos}\n' ;;
  *FROM\ blobs*) printf 'docs/a.pdf\t%s\n' "$(printf 'x' | sha256sum | cut -d' ' -f1)" ;;
  *shred_log*) printf '11111111-1111-1111-1111-111111111111\t22222222-2222-2222-2222-222222222222\t2026-11-30T10:00:00+00\n' ;;
  *) printf 'pii_vault\t3\nshred_log\t1\nsubject_keys\t2\n' ;;
esac
STUB
  cat > "$dir/bin/mc" <<'STUB'
#!/usr/bin/env bash
# mc mirror [flagi] ZRODLO CEL: tworzy w CELU jeden obiekt docs/a.pdf.
args=("$@"); dest="${args[-1]}"
mkdir -p "$dest/docs"; printf 'x' > "$dest/docs/a.pdf"
STUB
  chmod +x "$dir/bin/pg_dump" "$dir/bin/psql" "$dir/bin/mc"
}

make_age_key() {
  local dir="$1"
  age-keygen -o "$dir/age.key" >/dev/null 2>&1
  age-keygen -y "$dir/age.key" > "$dir/age.pub"
}
