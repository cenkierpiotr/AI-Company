# Runbook: aktualizacja instancji (M6-T08)

Skrypt: `infra/install/update.sh <git-ref>` (zmienne: INSTANCE_NAME, INSTANCE_ROOT, BACKUP_CMD).

1. Skrypt robi kopie (backup.sh) do `$INSTANCE_ROOT/<nazwa>/backups`.
2. Zapamietuje biezacy commit, przelacza na ref, `up -d --build --wait`, migracje.
3. Przy bledzie wraca do poprzedniego commita i startuje stare obrazy; kod wyjscia 1.
4. Jesli migracja zmienila schemat przed bledem, przywroc dane z kopii (patrz backup-restore.md).

Test bez Dockera: `bash infra/install/test/update-rollback.sh`.

## Aktualizacja przez kreator

`bash infra/install/install-wizard.sh --update <git-ref>` rozpoznaje istniejącą instancję i wywołuje `update.sh` (kopia zapasowa, migracje, wycofanie przy błędzie). Zob. `docs/operator/instalator-kreator.md`.
