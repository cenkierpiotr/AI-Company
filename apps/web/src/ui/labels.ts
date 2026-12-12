// Centralna mapa przyjaznych etykiet (PL) dla kodów technicznych. Jedno miejsce prawdy dla pulpitu, skrzynki i powiadomień.

const INTENT_LABELS: Record<string, string> = {
  'email.draft_reply': 'Odpowiedź na e-mail',
  'email.draft_new': 'Nowy e-mail',
  'email.send': 'Wysłanie e-maila',
  'payment.prepare': 'Przygotowanie płatności',
  'payment.draft': 'Szkic płatności',
  'payment.send': 'Wysłanie płatności',
  'payments.create': 'Nowa płatność',
  'crm.send_email': 'E-mail do klienta',
  'crm.tag': 'Oznaczenie klienta w CRM',
  'task.create': 'Nowe zadanie',
  'task.propose': 'Propozycja zadania',
  'procurement.order': 'Zamówienie zakupowe',
  'procurement.contract_sign': 'Podpisanie umowy zakupowej',
  'support.exception': 'Wyjątek w obsłudze klienta',
  'support.reply': 'Odpowiedź dla klienta',
  'qms.review_approve': 'Zatwierdzenie przeglądu jakości',
  'pr.publish': 'Publikacja komunikatu PR',
  'policies.publish': 'Publikacja polityki',
  'isms.soa_accept': 'Akceptacja deklaracji stosowania',
  'hr.offer': 'Oferta pracy',
  'contract.sign': 'Podpisanie umowy',
  'bhp.risk_approve': 'Zatwierdzenie oceny ryzyka BHP',
  'rnd.patent_filing': 'Zgłoszenie patentowe',
  'risk.accept': 'Akceptacja ryzyka',
  'projects.charter': 'Karta projektu',
  'offer.send': 'Wysłanie oferty',
  'km.publish': 'Publikacja w bazie wiedzy',
  'itsm.change_approve': 'Zatwierdzenie zmiany IT',
  'ir.publish': 'Publikacja dla inwestorów',
  'group.settle': 'Rozliczenie w grupie spółek',
  'facilities.lease': 'Umowa najmu',
  'campaign.send': 'Wysyłka kampanii',
  'bi.report_publish': 'Publikacja raportu',
  'sms.send': 'Wysłanie SMS',
  'ledger.close': 'Zamknięcie okresu księgowego',
  'internal.send': 'Wiadomość wewnętrzna',
  'insurance.renewal_decide': 'Decyzja o odnowieniu ubezpieczenia',
  'insurance.claim_submit': 'Zgłoszenie szkody',
  'authority.submit': 'Pismo do urzędu',
  'strategy.activate': 'Uruchomienie strategii',
  'settlement.approve': 'Zatwierdzenie rozliczenia',
  'service_billing.invoice_draft_approval': 'Zatwierdzenie faktury za usługi',
};

const SEGMENT_PL: Record<string, string> = {
  email: 'e-mail', payment: 'płatność', payments: 'płatności', crm: 'CRM', task: 'zadanie', send: 'wysłanie', create: 'utworzenie', draft: 'szkic', reply: 'odpowiedź',
  publish: 'publikacja', approve: 'zatwierdzenie', sign: 'podpisanie', prepare: 'przygotowanie', order: 'zamówienie', report: 'raport', offer: 'oferta', contract: 'umowa',
};

/** Przyjazna nazwa akcji agenta. Zna kody `intent.*`; nieznane zamienia na czytelny tekst zamiast pokazywać kod. */
export function intentLabel(type: string | null | undefined): string {
  const raw = (type ?? '').trim();
  if (raw === '') return 'Pozycja do decyzji';
  const key = raw.replace(/^intent\./, '');
  const hit = INTENT_LABELS[key];
  if (hit) return hit;
  const words = key.split(/[._\-\s]+/).filter(Boolean).map((w) => SEGMENT_PL[w.toLowerCase()] ?? w.replace(/_/g, ' '));
  if (words.length === 0) return 'Pozycja do decyzji';
  const text = words.join(' ');
  return text.charAt(0).toLocaleUpperCase('pl-PL') + text.slice(1);
}

export const ZONE_LABEL_PL: Record<string, string> = { critical: 'Krytyczne', attention: 'Wymaga uwagi', routine: 'Rutynowe' };
export const ZONE_HINT_PL: Record<string, string> = { critical: 'Zrób to najpierw', attention: 'Warto zerknąć dziś', routine: 'Spokojnie, zwykła rutyna' };

export const ROLE_PL: Record<string, string> = { admin: 'administrator', approver: 'zatwierdzający', viewer: 'podgląd', compliance: 'zgodność', operator: 'operator' };
export function roleLabel(role: string): string { return ROLE_PL[role] ?? role; }

// Etykiety popularnych wartości wyliczeniowych (status, priorytet, wyniki) pokazywanych w tabelach modułów.
const ENUM_PL: Record<string, string> = {
  open: 'Otwarte', closed: 'Zamknięte', new: 'Nowe', pending: 'Oczekuje', planned: 'Zaplanowane', in_progress: 'W toku', done: 'Gotowe', completed: 'Zakończone',
  draft: 'Szkic', active: 'Aktywne', inactive: 'Nieaktywne', archived: 'Zarchiwizowane', approved: 'Zatwierdzone', rejected: 'Odrzucone', acknowledged: 'Potwierdzone',
  published: 'Opublikowane', sent: 'Wysłane', failed: 'Błąd', ok: 'W porządku', paid: 'Opłacone', unpaid: 'Nieopłacone', overdue: 'Po terminie', cancelled: 'Anulowane', canceled: 'Anulowane',
  blocked: 'Zablokowane', resolved: 'Rozwiązane', accepted: 'Zaakceptowane', mitigated: 'Ograniczone', identified: 'Zidentyfikowane', expired: 'Wygasłe', revoked: 'Odwołane',
  low: 'Niski', normal: 'Normalny', medium: 'Średni', high: 'Wysoki', urgent: 'Pilny', critical: 'Krytyczny', minor: 'Drobny', major: 'Poważny',
  human: 'Człowiek', agent: 'Agent AI', mailbox: 'Skrzynka', inbound: 'Przychodzące', outbound: 'Wychodzące', all: 'Wszystko', routine: 'Rutynowe', attention: 'Wymaga uwagi',
  vacation: 'Urlop', sick_leave: 'Zwolnienie lekarskie', business_trip: 'Podróż służbowa', other: 'Inny powód', trusted: 'Zaufane', untrusted: 'Niezaufane',
  unacceptable: 'Niedopuszczalne', limited: 'Ograniczone', minimal: 'Minimalne', formal: 'Formalny', friendly: 'Przyjazny', neutral: 'Neutralny',
};

/** Czytelna etykieta wartości wyliczeniowej; nieznane wartości zostają bez zmian. */
export function enumLabel(v: string): string {
  return ENUM_PL[v.trim().toLowerCase()] ?? v;
}

const BAD = new Set(['failed', 'rejected', 'overdue', 'blocked', 'critical', 'urgent', 'expired', 'revoked', 'unacceptable']);
const WARN = new Set(['pending', 'high', 'new', 'attention', 'planned', 'draft', 'major', 'untrusted']);
export function enumTone(v: string): 'warn' | 'danger' | undefined {
  const k = v.trim().toLowerCase();
  return BAD.has(k) ? 'danger' : WARN.has(k) ? 'warn' : undefined;
}

/** Czy wartość wygląda na kod techniczny w stylu intent.xyz lub snake_case z kropką. */
export function looksLikeCode(v: string): boolean {
  return /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/.test(v);
}
