-- W48 Task 3: rejestr dzialow wlaczonych w firmie (ukrywanie w UI web). Dzialy rdzeniowe (core) nie moga byc wylaczone.

CREATE TABLE department_registry (
  code       text PRIMARY KEY CHECK (code IN ('finance', 'p2p', 'compliance', 'audit', 'it', 'sales', 'support', 'marketing', 'hr', 'collections', 'logistics', 'legal', 'authorities')),
  enabled    boolean NOT NULL,
  core       boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  updated_by uuid,
  CHECK (NOT core OR enabled)
);

GRANT SELECT, INSERT ON department_registry TO app_rw;
GRANT UPDATE (enabled, updated_at, updated_by) ON department_registry TO app_rw;
