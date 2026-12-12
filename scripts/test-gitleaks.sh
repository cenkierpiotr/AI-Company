#!/usr/bin/env bash
# Dowodzi, ze gitleaks z .gitleaks.toml blokuje przykladowy klucz (i przepuszcza czyste repo).
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q .
git config user.email ci@example.invalid
git config user.name ci
echo 'hello' > ok.txt
git add . && git commit -qm clean
gitleaks detect --redact --no-banner -c "$root/.gitleaks.toml" >/dev/null 2>&1 \
  || { echo 'test-gitleaks: czyste repo nie powinno failowac' >&2; exit 1; }
# Skladany w locie, zeby ten plik sam nie zawieral wzorca klucza.
tok="ghp_$(printf 'R7xK2mQ9vL4nT8bW3yZ6cD1fG5hJ0aSe')pU"
printf 'GITHUB_TOKEN=%s\n' "$tok" > leak.env
git add . && git commit -qm leak
if gitleaks detect --redact --no-banner -c "$root/.gitleaks.toml" >/dev/null 2>&1; then
  echo 'test-gitleaks: gitleaks NIE zablokowal przykladowego klucza' >&2
  exit 1
fi
echo 'test-gitleaks: OK (klucz zablokowany)'
