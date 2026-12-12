# Nazewnictwo modułów i flag

Rejestr w kodzie: `apps/core/src/module-flags.ts` (`MODULE_FLAGS`). Moduł włącza się wyłącznie jawnym `=1`.
Flaga oficjalna i aliasy działają równolegle; w nowej konfiguracji używaj flagi oficjalnej.

## Niespójności i rozwiązanie

| Moduł (katalog) | Trasa `/api/v1/` | Flaga oficjalna | Alias ENV | Uwagi |
| --- | --- | --- | --- | --- |
| knowledge-mgmt | `km` | `KNOWLEDGE_MGMT_ENABLED` | `KM_ENABLED` | trasa skrócona, katalog agentów `agents/knowledge-mgmt` |
| internal-audit | `internal-audit` | `INTERNAL_AUDIT_ENABLED` | `AUDIT_ENABLED` | stara nazwa `AUDIT_ENABLED` jest zbyt ogólna, działa nadal |
| bhp-esg | `bhp` | `BHP_ENABLED` | `BHP_ESG_ENABLED` | katalog agentów `agents/bhp` |
| investor-relations | `ir` | `INVESTOR_RELATIONS_ENABLED` | `IR_ENABLED` | |
| pr-comms | `pr` | `PR_ENABLED` | `PR_COMMS_ENABLED` | |
| r-and-d | `rnd` | `RND_ENABLED` | `R_AND_D_ENABLED` | |
| industry | `industry` | `INDUSTRY_ENABLED` | brak | brak wcześniej agenta i procesu, dodano `industry-advisor` i `industry-apply` |

Pozostałe moduły mają flagę `<KATALOG_WIELKIMI>_ENABLED` i trasę równą katalogowi (np. `ITSM_ENABLED`, `/api/v1/itsm`).
Bez zmian zostały osobne flagi funkcji szczególnych: `KSEF_EXPORT_ENABLED`, `KSEF_WRITE_ENABLED`, `ERP_IMPORT_ENABLED`, `VENDOR_REGISTRIES_ENABLED`, `BANK_EXEC_ENABLED`.
Katalog `agents/sales` obsługuje moduł `crm` (proces `sales-lead`); agent higieny danych CRM leży w `agents/crm`.

## Nowe flagi (W2, domyślnie wyłączone)

- `CRM_ENABLED`, `MARKETING_ENABLED` (wymaga także `CRM_ENABLED`, bo korzysta ze zgód), `LEGAL_ENABLED`, `COLLECTIONS_ENABLED`.
- `COLLECTIONS_ENABLED` włącza windykację (draft); `BANK_EXEC_ENABLED` nadal dotyczy wyłącznie wykonania płatności.
- Przy wyłączonym module trasy `/api/v1/<modul>/*` nie są rejestrowane.
- `INTERNAL_AUDIT_ENABLED`, `KM_ENABLED`, `BHP_ESG_ENABLED`, `IR_ENABLED`, `PR_COMMS_ENABLED`, `R_AND_D_ENABLED` to oficjalna nazwa lub aliasy opisane wyżej.

## MCP (tylko odczyt)

`domain_list_modules` i `domain_query` (`apps/mcp-server/src/domain-tools.ts`) korzystają z tego rejestru. `domain_query` zwraca dane wyłącznie z włączonych modułów, przez wstrzyknięte czytniki, z filtrem ACL.
