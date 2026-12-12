#!/usr/bin/env bash
# Testy skryptów ops bez Dockera: składnia, shellcheck (jeśli jest), testy z atrapami.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
OPS="$(dirname "$HERE")"
rc=0
for f in "$OPS"/*.sh "$HERE"/*.sh "$HERE"/../../pki/*.sh "$HERE"/../../nats/*.sh "$HERE"/../../install/*.sh "$HERE"/../../install/test/*.sh "$HERE"/../chaos/*.sh; do
  bash -n "$f" || { echo "bash -n: błąd w $f" >&2; rc=1; }
done
if command -v shellcheck >/dev/null 2>&1; then
  shellcheck -x "$OPS"/*.sh "$HERE"/*.sh || rc=1
else
  echo 'uwaga: brak shellcheck, pominięto'
fi
for t in night-guard backup offsite-kek restore-precheck chaos-guard prometheus-rules smoke-p0; do
  bash "$HERE/$t.test.sh" || rc=1
done
bash "$HERE/../../pki/test/pki.test.sh" || rc=1
for t in install.e2e fresh-install multi-instance-isolation update-rollback; do
  bash "$HERE/../../install/test/$t.sh" || rc=1
done
# Prawdziwy e2e swiezej instalacji (docker compose, bez atrap): tylko na hoscie z dockerem i na zadanie.
if [ "${ACOS_E2E_REAL:-0}" = 1 ]; then
  bash "$HERE/../../install/test/fresh-install-real.sh" || rc=1
fi
exit "$rc"
