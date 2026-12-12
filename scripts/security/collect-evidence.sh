#!/usr/bin/env bash
# Zbiera dowody dla audytora z repo do katalogu poza repo. Tylko odczyt repo.
# Nie czyta .env, .ai/LOCAL.md ani kluczy. Uzycie: collect-evidence.sh <katalog-wyjsciowy>
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
out=${1:-}
[ -n "$out" ] || { echo "uzycie: $0 <katalog-wyjsciowy>" >&2; exit 2; }
parent=$(cd "$(dirname "$out")" 2>/dev/null && pwd) || { echo "katalog nadrzedny nie istnieje" >&2; exit 2; }
abs="$parent/$(basename "$out")"
case "$abs" in
  "$root"|"$root"/*) echo "katalog wyjsciowy musi byc poza repo" >&2; exit 2 ;;
esac
if [ -e "$abs" ] && [ -n "$(ls -A "$abs" 2>/dev/null)" ]; then
  echo "katalog wyjsciowy nie jest pusty: $abs" >&2; exit 2
fi
mkdir -p "$abs"
out="$abs"
cd "$root"

{
  echo "commit: $(git rev-parse HEAD)"
  echo "branch: $(git rev-parse --abbrev-ref HEAD)"
  echo "dirty_files: $(git status --porcelain | wc -l)"
  echo "date_utc: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
} > "$out/repo.txt"

# Kopia dokumentow dla audytora (tylko sledzone pliki).
git ls-files 'docs/adr/*' 'docs/security/*' 'docs/compliance/*' 'docs/runbooks/*' | while read -r f; do
  mkdir -p "$out/$(dirname "$f")"
  cp "$f" "$out/$f"
done

git ls-files > "$out/tracked-files.txt"
git ls-files 'packages/db/migrations/*' > "$out/migrations.txt"
git ls-files | grep -E '\.(test|spec)\.(ts|tsx)$|\.test\.sh$' > "$out/tests.txt" || true
git ls-files 'packages/testing/adversarial/*' 'tests/adversarial/*' > "$out/adversarial-files.txt"
git ls-files 'infra/*' 'scripts/*' '.github/*' '.gitleaks.toml' 'package.json' 'pnpm-lock.yaml' > "$out/infra-files.txt"

# Statystyki korpusu adwersarialnego.
{
  echo "pliki_korpusu: $(git ls-files 'packages/testing/adversarial/corpus/*' 'tests/adversarial/*/corpus.json' | wc -l)"
  git ls-files 'tests/adversarial/*/corpus.json' | while read -r f; do
    printf '%s wpisy_id=%s\n' "$f" "$(grep -c '"id"' "$f" || true)"
  done
} > "$out/adversarial-stats.txt"

# Kontrole statyczne do przegladu przez audytora (liczby i miejsca, bez wartosci sekretow).
{
  echo "# wystapienia cmd.* w kodzie (oczekiwane: producent tylko policy-engine)"
  git grep -nE "cmd\.[a-z_]+\.[a-z_]+" -- 'apps/*/src' 'packages/*/src' | head -300 || true
  echo
  echo "# wywolania executePayment (oczekiwane: jedna sciezka)"
  git grep -n "executePayment" -- 'apps/*/src' 'packages/*/src' || true
  echo
  echo "# eval, new Function, child_process w kodzie produkcyjnym"
  git grep -nE "\beval\(|new Function\(|child_process" -- 'apps/*/src' 'packages/*/src' || true
  echo
  echo "# odczyty process.env (przeglad dostepu do konfiguracji)"
  git grep -n "process\.env" -- 'apps/*/src' 'packages/*/src' | head -300 || true
} > "$out/static-checks.txt"

# RLS i granty w migracjach.
git grep -nEi "row level security|create policy|grant |revoke " -- 'packages/db/migrations' > "$out/db-security-statements.txt" || true

# Zaleznosci (wejscie do SCA).
if command -v pnpm >/dev/null 2>&1; then
  pnpm ls -r --depth 0 --json > "$out/deps.json" 2>/dev/null || echo '[]' > "$out/deps.json"
  # audit wymaga sieci: tylko na zyczenie (ACOS_EVIDENCE_AUDIT=1).
  if [ "${ACOS_EVIDENCE_AUDIT:-0}" = "1" ]; then
    pnpm audit --json > "$out/pnpm-audit.json" 2>/dev/null || echo '{"note":"audit niedostepny"}' > "$out/pnpm-audit.json"
  else
    echo '{"note":"pominiety, ustaw ACOS_EVIDENCE_AUDIT=1"}' > "$out/pnpm-audit.json"
  fi
fi

# Skan sekretow w repo.
if command -v gitleaks >/dev/null 2>&1; then
  if gitleaks detect --redact --no-banner -c .gitleaks.toml > "$out/gitleaks.txt" 2>&1; then
    echo "gitleaks: czysto" >> "$out/repo.txt"
  else
    echo "gitleaks: ZNALEZIONO (patrz gitleaks.txt), nie przekazuj paczki" >> "$out/repo.txt"
  fi
else
  echo "gitleaks: niedostepny" >> "$out/repo.txt"
fi

( cd "$out" && find . -type f ! -name MANIFEST.sha256 -print0 | sort -z | xargs -0 sha256sum > MANIFEST.sha256 )
echo "gotowe: $out ($(wc -l < "$out/MANIFEST.sha256") plikow, MANIFEST.sha256)"
