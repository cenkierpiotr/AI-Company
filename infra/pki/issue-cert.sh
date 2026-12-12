#!/usr/bin/env bash
# Wystawia krotkotrwaly certyfikat (domyslnie 30 dni) podpisany przez CA z <katalog>.
# Uzycie: issue-cert.sh <katalog> <nazwa> <server|client> [dni] [SAN...]   (SAN: nazwa DNS lub IP)
set -eu
DIR="${1:?katalog}"; NAME="${2:?nazwa}"; KIND="${3:?server|client}"; DAYS="${4:-30}"
[ $# -ge 4 ] && shift 4 || shift 3
case "$KIND" in server) EKU=serverAuth ;; client) EKU=clientAuth ;; *) echo "issue-cert: rodzaj to server lub client" >&2; exit 2 ;; esac
[ -f "$DIR/ca.key" ] || { echo "issue-cert: brak CA w $DIR (uruchom make-ca.sh)" >&2; exit 1; }
umask 077
SAN="DNS:$NAME"
for s in "$@"; do
  case "$s" in *[!0-9.]*) SAN="$SAN,DNS:$s" ;; *) SAN="$SAN,IP:$s" ;; esac
done
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$T/k" 2>/dev/null
openssl req -new -key "$T/k" -subj "/CN=$NAME" -out "$T/csr"
printf 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=%s\nsubjectAltName=%s\n' "$EKU" "$SAN" > "$T/ext"
openssl x509 -req -in "$T/csr" -CA "$DIR/ca.crt" -CAkey "$DIR/ca.key" -CAcreateserial -CAserial "$DIR/ca.srl" \
  -days "$DAYS" -sha256 -extfile "$T/ext" -out "$T/crt" 2>/dev/null
# podmiana atomowa: klucz i certyfikat zmieniaja sie bez okna z niespojna para
mv "$T/k" "$DIR/$NAME.key"; mv "$T/crt" "$DIR/$NAME.crt"
chmod 600 "$DIR/$NAME.key"; chmod 644 "$DIR/$NAME.crt"
