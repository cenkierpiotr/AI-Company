#!/usr/bin/env bash
# Rotacja certyfikatu (30 dni) bez przestoju: tylko w dzien (guard ciszy nocnej, Europe/Warsaw).
# Uzycie: PKI_DIR=<katalog> rotate-certs.sh <nazwa> <server|client> [SAN...]
# Po rotacji serwer MCP przeladowuje TLS (reloadTls) bez zrywania polaczen.
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
bash "$HERE/night-guard.sh" || exit $?
DIR="${PKI_DIR:?ustaw PKI_DIR}"; NAME="${1:?nazwa}"; KIND="${2:?server|client}"; shift 2
bash "$HERE/../pki/issue-cert.sh" "$DIR" "$NAME" "$KIND" 30 "$@"
echo "rotate-certs: $NAME odnowiony ($(openssl x509 -in "$DIR/$NAME.crt" -enddate -noout))"
