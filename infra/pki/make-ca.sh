#!/usr/bin/env bash
# Tworzy wewnetrzne CA (ca.crt, ca.key chmod 600) w podanym katalogu. Nic nie trafia do repo.
# Uzycie: make-ca.sh <katalog>
set -eu
DIR="${1:?uzycie: make-ca.sh <katalog>}"
mkdir -p "$DIR"; chmod 700 "$DIR"
umask 077
[ -e "$DIR/ca.key" ] && { echo "make-ca: CA juz istnieje w $DIR" >&2; exit 1; }
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$DIR/ca.key" 2>/dev/null
openssl req -x509 -new -key "$DIR/ca.key" -sha256 -days 3650 -subj "/CN=ACOS internal CA" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" -out "$DIR/ca.crt"
chmod 600 "$DIR/ca.key"; chmod 644 "$DIR/ca.crt"
