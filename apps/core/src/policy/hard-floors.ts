import type { ActionCategory, ApprovalMode, ResolvedCategory } from '@acos/contracts';
import { UNCATEGORIZED } from '@acos/contracts';

// Rejestr podłóg twardych (ADR-0025): niezależnie od polityki wynik nie bywa luźniejszy niż podłoga.
// Każda podłoga ma stabilny identyfikator i komunikat dla UI (kłódka w macierzy).

export interface HardFloor {
  id: string;
  mode: ApprovalMode;
  messagePl: string;
}

export const FLOOR_IDS = {
  killSwitch: 'kill_switch',
  dataDeletion: 'data_deletion_irreversible',
  uncategorized: 'uncategorized_fail_closed',
  untrustedParam: 'untrusted_exec_param',
  consentMissing: 'high_risk_consent_missing',
  noConsentRecord: 'no_marketing_consent_or_suppressed',
  limit: 'limit_exceeded',
  incident: 'incident_degraded',
} as const;

// Kategorie, w których tryb auto wymaga osobnego, jawnego potwierdzenia właściciela (zapis w audycie).
export const CONSENT_REQUIRED_CATEGORIES: readonly ActionCategory[] = ['payment', 'tax_filing'];

export interface FloorFacts {
  category: ResolvedCategory;
  killSwitchEngaged: boolean;
  // Parametr wykonawczy z niezaufanej treści bez zatwierdzenia człowieka.
  untrustedExecParam: boolean;
  // Czy właściciel złożył jawne potwierdzenie luzowania danej kategorii (approval_consents).
  consentRecorded: boolean;
  // Odbiorca bez wymaganej zgody lub na liście wykluczeń.
  recipientBlocked: boolean;
  limitExceeded: boolean;
  incidentDegraded: boolean;
}

export function isConsentRequired(category: ResolvedCategory): boolean {
  return (CONSENT_REQUIRED_CATEGORIES as readonly string[]).includes(category);
}

// Funkcja czysta: lista podłóg, które zadziałały dla tej akcji.
export function evaluateHardFloors(f: FloorFacts): HardFloor[] {
  const out: HardFloor[] = [];
  const req = (id: string, messagePl: string): void => {
    out.push({ id, mode: 'require_approval', messagePl });
  };
  if (f.killSwitchEngaged) req(FLOOR_IDS.killSwitch, 'Aktywny kill switch: akcja wymaga człowieka.');
  if (f.category === 'data_deletion') {
    req(FLOOR_IDS.dataDeletion, 'Usuwanie danych jest nieodwracalne: zawsze wymaga Twojej akceptacji (nie do wyłączenia).');
  }
  if (f.category === UNCATEGORIZED) req(FLOOR_IDS.uncategorized, 'Nowy, niezaklasyfikowany typ akcji: wymaga akceptacji do czasu przypisania kategorii.');
  if (f.untrustedExecParam) req(FLOOR_IDS.untrustedParam, 'Parametr wykonawczy pochodzi z niezaufanej treści: wymaga człowieka.');
  if (isConsentRequired(f.category) && !f.consentRecorded) {
    req(FLOOR_IDS.consentMissing, 'Automat w tej kategorii wymaga osobnego, jawnego potwierdzenia właściciela (skutki prawne).');
  }
  if (f.recipientBlocked) req(FLOOR_IDS.noConsentRecord, 'Odbiorca bez wymaganej zgody lub na liście wykluczeń.');
  if (f.limitExceeded) req(FLOOR_IDS.limit, 'Przekroczono limit akcji automatycznych: do końca okna wymagana akceptacja.');
  if (f.incidentDegraded) req(FLOOR_IDS.incident, 'Po incydencie agent i kategoria wróciły do akceptacji; ponowne włączenie robi człowiek.');
  return out;
}

// Podłogi stałe widoczne w UI niezależnie od konkretnej akcji (kłódki).
export function lockedCategories(): ReadonlyArray<{ category: ActionCategory; floorId: string; messagePl: string }> {
  return [
    { category: 'data_deletion', floorId: FLOOR_IDS.dataDeletion, messagePl: 'Usuwanie danych jest nieodwracalne: zawsze wymaga Twojej akceptacji.' },
  ];
}
