# Macierz pokrycia procesów przez konektory IN/OUT

Plik generowany: `node scripts/connectors-matrix.mjs`. Nie edytuj ręcznie.

Procesów: 48. Konektorów z manifestem: 34.
Status wszystkich konektorów: zbudowany wg dokumentacji, niezweryfikowany na żywo.

## Proces -> konektory

| Proces | Konektory | Luka |
|---|---|---|
| accounting-close | bank-statements (in), erp-read (in) |  |
| agile-retro | - | tak |
| agile-sprint-close | - | tak |
| authority-filing | edeklaracje (out), jpk (out), zus (in) |  |
| bhp-risk-review | - | tak |
| bi-report | - | tak |
| board-resolution | esign (out), storage-ext (both) |  |
| budgeting-cycle | - | tak |
| change-mgmt-rollout | - | tak |
| collections | bank-statements (in), email-out (out), erp-read (in), messengers (out), payments-pl (out), payments-stripe (out), sms-gateway (out), whitelist (in) |  |
| company-profile | gus (in), registries (both), vies (in), whitelist (in) |  |
| controls-testing | - | tak |
| crm-data-hygiene | crm-saas (both), helpdesk-saas (both) |  |
| facility-lease | - | tak |
| group-settlement | - | tak |
| hr-recruitment | esign (out), storage-ext (both) |  |
| industry-apply | - | tak |
| insurance-claim | - | tak |
| insurance-renewal | - | tak |
| internal-audit | - | tak |
| investor-relations | calendar (both) |  |
| isms-review | - | tak |
| itsm-change | crm-saas (both), helpdesk-saas (both) |  |
| knowledge-publish | publish (out), storage-ext (both) |  |
| lean-sixsigma-gate | - | tak |
| legal-contract | esign (out), storage-ext (both) |  |
| logistics-fulfilment | carrier (out), carrier-dhl-ups (out), carrier-dpd-gls (out), carrier-inpost (out), shop-market (both), shop-oss (both) |  |
| maintenance-breakdown | - | tak |
| maintenance-inspection | - | tak |
| marketing-campaign | publish (out) |  |
| order-to-cash | bank-statements (in), carrier (out), email-out (out), erp-extra (out), erp-read (in), ksef-write (out), messengers (out), payments-pl (out), payments-stripe (out), shop-market (both), shop-oss (both), sms-gateway (out), vies (in) |  |
| p2p | bank-draft (out), bank-exec (out), erp-read (in), gus (in), imap-in (in), ksef-read (in), po-wz-import (in), vies (in), whitelist (in) |  |
| payroll-monthly | bank-draft (out), bank-exec (out), zus (in) |  |
| pmo-change-request | - | tak |
| pmo-retrospective | - | tak |
| policies-publish | publish (out) |  |
| portals-draft-review | - | tak |
| press-release | publish (out) |  |
| production-order | - | tak |
| project-lifecycle | - | tak |
| purchase-to-order | po-wz-import (in) |  |
| qms-review | - | tak |
| rd-patent-filing | - | tak |
| risk-assessment | - | tak |
| sales-lead | crm-saas (both), gus (in), helpdesk-saas (both), imap-in (in), saas (out) |  |
| service-billing-invoice-draft | erp-extra (out) |  |
| strategy-okr-cycle | - | tak |
| support-ticket | crm-saas (both), helpdesk-saas (both), imap-in (in), saas (out) |  |

Procesy bez konektora (luka): 26 z 48.

## Konektor -> procesy

| Konektor | Kierunek | Procesy |
|---|---|---|
| bank-draft | out | p2p, payroll-monthly |
| bank-exec | out | p2p, payroll-monthly |
| bank-statements | in | order-to-cash, collections, accounting-close |
| calendar | both | investor-relations |
| carrier | out | logistics-fulfilment, order-to-cash |
| carrier-dhl-ups | out | logistics-fulfilment |
| carrier-dpd-gls | out | logistics-fulfilment |
| carrier-inpost | out | logistics-fulfilment |
| crm-saas | both | sales-lead, crm-data-hygiene, support-ticket, itsm-change |
| edeklaracje | out | authority-filing |
| email-out | out | order-to-cash, collections |
| erp-extra | out | order-to-cash, service-billing-invoice-draft |
| erp-read | in | order-to-cash, collections, accounting-close, p2p |
| esign | out | legal-contract, board-resolution, hr-recruitment |
| gus | in | company-profile, sales-lead, p2p |
| helpdesk-saas | both | support-ticket, itsm-change, sales-lead, crm-data-hygiene |
| imap-in | in | p2p, sales-lead, support-ticket |
| jpk | out | authority-filing |
| ksef-read | in | p2p |
| ksef-write | out | order-to-cash |
| messengers | out | order-to-cash, collections |
| payments-pl | out | order-to-cash, collections |
| payments-stripe | out | order-to-cash, collections |
| po-wz-import | in | purchase-to-order, p2p |
| publish | out | marketing-campaign, press-release, knowledge-publish, policies-publish |
| registries | both | company-profile |
| saas | out | support-ticket, sales-lead |
| shop-market | both | order-to-cash, logistics-fulfilment |
| shop-oss | both | order-to-cash, logistics-fulfilment |
| sms-gateway | out | order-to-cash, collections |
| storage-ext | both | legal-contract, board-resolution, hr-recruitment, knowledge-publish |
| vies | in | p2p, order-to-cash, company-profile |
| whitelist | in | p2p, collections, company-profile |
| zus | in | payroll-monthly, authority-filing |
