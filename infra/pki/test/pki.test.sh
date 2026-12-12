#!/usr/bin/env bash
# M1-T04: testy skryptow PKI bez serwera: CA, certyfikaty 30 dni, brak kluczy w repo, rotacja tylko w dzien.
set -u
PKI="$(cd "$(dirname "$0")/.." && pwd)"
OPS="$(dirname "$PKI")/ops"
REPO="$(dirname "$(dirname "$PKI")")"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
fail=0
ck() { if [ "$1" -eq 0 ]; then echo "ok: $2"; else echo "BLAD: $2" >&2; fail=1; fi; }

bash "$PKI/make-ca.sh" "$W" >/dev/null 2>&1; ck $? "make-ca.sh tworzy CA"
bash "$PKI/issue-cert.sh" "$W" core server 30 localhost 127.0.0.1 >/dev/null 2>&1; ck $? "issue-cert.sh server"
bash "$PKI/issue-cert.sh" "$W" agent1 client 30 >/dev/null 2>&1; ck $? "issue-cert.sh client"
openssl verify -CAfile "$W/ca.crt" "$W/core.crt" "$W/agent1.crt" >/dev/null 2>&1; ck $? "lancuch zweryfikowany przez CA"
openssl x509 -in "$W/agent1.crt" -checkend $((29*86400)) -noout >/dev/null 2>&1; ck $? "waznosc ok. 30 dni (>29)"
! openssl x509 -in "$W/agent1.crt" -checkend $((31*86400)) -noout >/dev/null 2>&1; ck $? "waznosc nie dluzsza niz 30 dni"
[ "$(stat -c %a "$W/ca.key")" = 600 ]; ck $? "klucz CA chmod 600"
! git -C "$REPO" ls-files | grep -E '\.(key|pem)$|nkeys\.conf$' >/dev/null; ck $? "brak kluczy w repo"

# rotate-certs: noca odmowa (kod 75), w dzien dziala
night="$(TZ=UTC date -d '2026-12-01 21:00:00' +%s)"; day="$(TZ=UTC date -d '2026-12-01 11:00:00' +%s)"
PKI_DIR="$W" NIGHT_GUARD_NOW_EPOCH="$night" bash "$OPS/rotate-certs.sh" core server localhost >/dev/null 2>&1; [ $? -eq 75 ]; ck $? "rotate-certs odmawia w nocy (75)"
before="$(openssl x509 -in "$W/core.crt" -serial -noout)"
PKI_DIR="$W" NIGHT_GUARD_NOW_EPOCH="$day" bash "$OPS/rotate-certs.sh" core server localhost >/dev/null 2>&1; ck $? "rotate-certs dziala w dzien"
[ "$before" != "$(openssl x509 -in "$W/core.crt" -serial -noout)" ]; ck $? "rotacja zmienia numer seryjny"
exit "$fail"
