#!/usr/bin/env bash
# Test skladni regul Prometheus: promtool check rules (jesli jest), w przeciwnym razie kontrola strukturalna w python3/yaml.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
RULES="$HERE/../../prometheus/rules"
fail=0
for f in "$RULES"/*.yml; do
  if command -v promtool >/dev/null 2>&1; then
    promtool check rules "$f" >/dev/null || { echo "BŁĄD: promtool odrzucił $f" >&2; fail=1; }
  elif command -v python3 >/dev/null 2>&1 && python3 -c 'import yaml' 2>/dev/null; then
    python3 - "$f" <<'PY' || { echo "BŁĄD: struktura reguł w $f" >&2; fail=1; }
import sys, yaml
d = yaml.safe_load(open(sys.argv[1]))
assert isinstance(d, dict) and d.get('groups'), 'brak groups'
for g in d['groups']:
    assert g.get('name') and g.get('rules'), 'grupa bez nazwy lub regul'
    for r in g['rules']:
        assert r.get('alert') and r.get('expr'), 'regula bez alert/expr'
        assert r.get('labels', {}).get('severity') in ('warning', 'critical'), r['alert'] + ': severity'
        assert r.get('annotations', {}).get('summary'), r['alert'] + ': brak summary'
PY
  else
    echo "uwaga: brak promtool i python3 yaml, pominięto $f"
  fi
done
[ "$fail" -eq 0 ] && echo "prometheus-rules.test: OK"
exit "$fail"
