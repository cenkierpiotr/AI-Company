import { intentSubject } from '@acos/contracts';
import type { FlowItem } from '../w53-common/approval-flow.js';
// W53 Task 53: analityka/BI. Definicje metryk to rejestr; raporty to wylacznie szkice, rozsylke/publikacje na zewnatrz zatwierdza czlowiek (intent.bi.report_publish).

export interface MetricDef {
  id: string;
  /** Unikalny kod, np. revenue_total. */
  code: string;
  name: string;
  unit: string;
  description: string;
  createdAt: string;
}

/** Wartosc punktowa metryki w okresie (np. 2026-Q4, 2026-11, 2026). */
export interface MetricValue {
  id: string;
  metricCode: string;
  period: string;
  value: number;
  createdAt: string;
}

export interface BiReport extends FlowItem {
  title: string;
  period: string;
  body: string;
}

export const BI_REPORT_PUBLISH_INTENT = intentSubject('bi', 'report_publish');
export const BI_AGENT_ID = '00000000-0000-4000-8000-000000005331';
