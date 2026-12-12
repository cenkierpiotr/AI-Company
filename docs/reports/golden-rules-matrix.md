# Macierz złotych reguł: dział x kanał x reguła

Plik generowany (`pnpm golden:matrix`), nie edytować ręcznie. Źródło: katalog reguł w `packages/contracts` (OIC-T11), kolumny kanałów z rejestru kanałów (OIC-T08).
Wersja katalogu: 1. Reguł: 30. Egzekwowane w runtime są wyłącznie reguły o statusie approved z wyzwalaczem intent.

## Macierz

| Dział | email | platnosci | zadania | harmonogram | zdarzenia | chat | sms | voice | webhook |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| finance | - | GR-FIN-001 | - | GR-FIN-002 | GR-FIN-003 | - | - | - | - |
| hr | - | - | GR-HRM-002 | GR-HRM-001 | GR-HRM-003 | - | - | - | - |
| sales | GR-SAL-001, GR-SAL-002 | - | - | - | GR-SAL-003 | - | - | - | - |
| marketing | GR-MKT-002 | - | - | - | GR-MKT-001, GR-MKT-003 | - | - | - | - |
| customer_support | - | GR-CUS-002 | - | GR-CUS-003 | GR-CUS-001 | - | - | - | - |
| operations | - | - | GR-OPS-001 | GR-OPS-002 | GR-OPS-003 | - | - | - | - |
| it | - | - | - | - | GR-ITS-001, GR-ITS-002, GR-ITS-003 | - | - | - | - |
| compliance | - | - | - | GR-CMP-001 | GR-CMP-002, GR-CMP-003 | - | - | - | - |
| legal | GR-LEG-003 | - | - | GR-LEG-002 | GR-LEG-001 | - | - | - | - |
| procurement | - | GR-PRC-001 | - | - | GR-PRC-002, GR-PRC-003 | - | - | - | - |

## Reguły

| Id | Dział | Kanał | Wyzwalacz | Waga | Pułap autonomii | Status | Właściciel | Przegląd do |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| GR-CMP-001 | compliance | harmonogram | schedule:quarterly | high | L2 | approved | compliance_officer | 2027-03-01 |
| GR-CMP-002 | compliance | zdarzenia | event:compliance.whistle.received | critical | L1 | approved | compliance_officer | 2027-03-01 |
| GR-CMP-003 | compliance | zdarzenia | event:compliance.rule.change_requested | critical | L1 | approved | compliance_officer | 2027-03-01 |
| GR-CUS-001 | customer_support | zdarzenia | event:support.ticket.accessed | high | L2 | approved | support_lead | 2027-03-01 |
| GR-CUS-002 | customer_support | platnosci | intent:intent.payment.prepare | high | L1 | approved | support_lead | 2027-03-01 |
| GR-CUS-003 | customer_support | harmonogram | schedule:daily | medium | L3 | approved | support_lead | 2027-03-01 |
| GR-FIN-001 | finance | platnosci | intent:intent.payment.prepare | critical | L1 | approved | cfo | 2027-03-01 |
| GR-FIN-002 | finance | harmonogram | schedule:weekly | high | L2 | approved | cfo | 2027-03-01 |
| GR-FIN-003 | finance | zdarzenia | event:report.finance.generated | high | L2 | approved | cfo | 2027-03-01 |
| GR-HRM-001 | hr | harmonogram | schedule:monthly | high | L2 | approved | hr_manager | 2027-03-01 |
| GR-HRM-002 | hr | zadania | intent:intent.task.create | high | L1 | approved | hr_manager | 2027-03-01 |
| GR-HRM-003 | hr | zdarzenia | event:hr.employee.onboarding_started | medium | L2 | approved | hr_manager | 2027-03-01 |
| GR-ITS-001 | it | zdarzenia | event:it.deploy.production_requested | critical | L1 | approved | cto | 2027-03-01 |
| GR-ITS-002 | it | zdarzenia | event:it.access.pii_requested | high | L2 | approved | cto | 2027-03-01 |
| GR-ITS-003 | it | zdarzenia | event:it.incident.detected | high | L3 | approved | cto | 2027-03-01 |
| GR-LEG-001 | legal | zdarzenia | event:legal.contract.signature_requested | critical | L1 | approved | general_counsel | 2027-03-01 |
| GR-LEG-002 | legal | harmonogram | schedule:daily | high | L2 | approved | general_counsel | 2027-03-01 |
| GR-LEG-003 | legal | email | intent:intent.email.draft_reply | critical | L1 | approved | general_counsel | 2027-03-01 |
| GR-MKT-001 | marketing | zdarzenia | event:marketing.content.ready | high | L1 | approved | cmo | 2027-03-01 |
| GR-MKT-002 | marketing | email | intent:intent.email.draft_new | critical | L1 | approved | cmo | 2027-03-01 |
| GR-MKT-003 | marketing | zdarzenia | event:marketing.campaign.launch_requested | medium | L2 | approved | cmo | 2027-03-01 |
| GR-OPS-001 | operations | zadania | intent:intent.task.create | medium | L2 | approved | coo | 2027-03-01 |
| GR-OPS-002 | operations | harmonogram | schedule:quarterly | high | L2 | approved | coo | 2027-03-01 |
| GR-OPS-003 | operations | zdarzenia | event:operations.deviation.reported | medium | L3 | approved | coo | 2027-03-01 |
| GR-PRC-001 | procurement | platnosci | intent:intent.payment.prepare | critical | L1 | approved | procurement_lead | 2027-03-01 |
| GR-PRC-002 | procurement | zdarzenia | event:procurement.vendor.first_payment_requested | high | L1 | approved | procurement_lead | 2027-03-01 |
| GR-PRC-003 | procurement | zdarzenia | event:procurement.order.created | medium | L2 | approved | procurement_lead | 2027-03-01 |
| GR-SAL-001 | sales | email | intent:intent.email.draft_new | high | L1 | approved | head_of_sales | 2027-03-01 |
| GR-SAL-002 | sales | email | intent:intent.email.draft_new | critical | L1 | approved | head_of_sales | 2027-03-01 |
| GR-SAL-003 | sales | zdarzenia | event:sales.offer.created | medium | L2 | approved | head_of_sales | 2027-03-01 |
