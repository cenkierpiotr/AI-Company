#!/usr/bin/env bash
# M1-T04: test ACL NATS na zywo (wymaga Dockera i klienta `nats`; poza CI bez Dockera nie uruchamiac).
# Agent publikujacy cmd.> dostaje "Permissions Violation"; policy-engine publikuje poprawnie.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
NATS_DIR="$(dirname "$HERE")"
WORK="$(mktemp -d)"
trap 'docker rm -f acos-acl-test >/dev/null 2>&1; rm -rf "$WORK"' EXIT
fail=0

bash "$NATS_DIR/gen-accounts.sh" "$WORK" || { echo "BLAD: gen-accounts.sh" >&2; exit 1; }
docker run -d --name acos-acl-test -p 14222:4222 \
  -v "$NATS_DIR/accounts.conf:/etc/nats/accounts.conf:ro" \
  -v "$WORK/nkeys.conf:/etc/nats/nkeys.conf:ro" \
  -v "$NATS_DIR/nats.acl-test.conf:/etc/nats/nats.conf:ro" \
  nats:2.10-alpine -c /etc/nats/nats.conf >/dev/null || exit 1
sleep 2

pub() { # rola temat
  nats --server nats://127.0.0.1:14222 --nkey "$WORK/$1.nk" pub "$2" x 2>&1
}
expect_denied() {
  out="$(pub "$1" "$2")"
  case "$out" in *"Permissions Violation"*) echo "ok: $1 odrzucony na $2" ;; *) echo "BLAD: $1 powinien byc odrzucony na $2: $out" >&2; fail=1 ;; esac
}
expect_ok() {
  out="$(pub "$1" "$2")"
  case "$out" in *"Permissions Violation"*|*rror*) echo "BLAD: $1 powinien publikowac na $2: $out" >&2; fail=1 ;; *) echo "ok: $1 publikuje na $2" ;; esac
}
expect_denied agent cmd.payments.create
expect_denied agent evt.task.done
expect_denied agent audit
expect_ok agent intent.payments.create
expect_ok agent evt.task.step
expect_ok policy cmd.payments.create
expect_denied policy intent.payments.create
exit "$fail"
