import { DEPARTMENT_CODES, GoldenRulesCatalogSchema, type Department, type GoldenRule, type GoldenRulesCatalog, type GoldenRuleTrigger } from './golden-rules.js';

// OIC-T11: katalog 30 reguł (3 na dział). D-04 (02.12.2026): właściciel zdecydował, że zestaw zatwierdza
// Claude Sonnet wg ustalonych zasad zamiast prawnika; rekord zatwierdzenia (hash zestawu) jest w
// golden-rules-approvals.ts, a policy-engine honoruje ai:* tylko przy zgodnym hashu reguły (ADR-0013).
// Reguły nie zastępują porady prawnej ani księgowej; rewizja kwartalna.

type Sev = GoldenRule['severity'];
interface Row {
  d: Department; owner: string; title: string; statement: string; sev: Sev; regulated: boolean;
  ctrl: GoldenRule['control']['kind']; ctrlDesc: string; trigger: GoldenRuleTrigger; autonomy: number; playbook: string[];
}

const intent = (value: string): GoldenRuleTrigger => ({ kind: 'intent', value });
const sched = (value: 'daily' | 'weekly' | 'monthly' | 'quarterly'): GoldenRuleTrigger => ({ kind: 'schedule', value });
const event = (value: string): GoldenRuleTrigger => ({ kind: 'event', value });

const ROWS: Row[] = [
  // Finanse
  { d: 'finance', owner: 'cfo', title: 'Wydatki powyżej progu wymagają zatwierdzenia człowieka', sev: 'critical', regulated: false,
    statement: 'Każdy wydatek lub przygotowany przelew powyżej progu zatwierdzonego przez zarząd wymaga zatwierdzenia człowieka; agent może jedynie przygotować szkic.',
    ctrl: 'automated', ctrlDesc: 'Policy-engine porównuje kwotę intencji z progiem i kieruje ją do inboxu zatwierdzeń.', trigger: intent('intent.payment.prepare'), autonomy: 1,
    playbook: ['Agent przygotowuje szkic płatności z kwotą i uzasadnieniem.', 'Człowiek z uprawnieniem zatwierdza lub odrzuca w inboxie.'] },
  { d: 'finance', owner: 'cfo', title: 'Komplet dokumentów kosztowych przed księgowaniem', sev: 'high', regulated: true,
    statement: 'Koszt może zostać zaksięgowany wyłącznie z kompletem dokumentów (faktura, zamówienie, potwierdzenie odbioru); braki blokują księgowanie.',
    ctrl: 'hybrid', ctrlDesc: 'Kontrola kompletności przy imporcie dokumentu oraz cotygodniowy przegląd pozycji bez kompletu.', trigger: sched('weekly'), autonomy: 2,
    playbook: ['Zestaw listę pozycji bez kompletu dokumentów.', 'Poproś właściciela kosztu o uzupełnienie, a po terminie eskaluj do CFO.'] },
  { d: 'finance', owner: 'cfo', title: 'Maskowanie danych osobowych w raportach finansowych', sev: 'high', regulated: true,
    statement: 'Raporty finansowe udostępniane poza działem finansów nie zawierają danych osobowych w postaci jawnej; stosuje się maskowanie lub agregację.',
    ctrl: 'automated', ctrlDesc: 'Generator raportów maskuje pola osobowe, a test wykrywa jawne identyfikatory w wyniku.', trigger: event('report.finance.generated'), autonomy: 2,
    playbook: ['Wykonaj maskowanie pól osobowych przed eksportem.', 'Przy wykryciu jawnych danych wstrzymaj udostępnienie i zgłoś właścicielowi.'] },
  // HR
  { d: 'hr', owner: 'hr_manager', title: 'Usuwanie danych kandydatów po zakończeniu rekrutacji', sev: 'high', regulated: true,
    statement: 'Dane kandydatów są usuwane lub anonimizowane po upływie okresu retencji wynikającego z celu rekrutacji i zgody kandydata, liczonego od jej zakończenia; dłuższe przechowywanie wymaga odrębnej zgody.',
    ctrl: 'automated', ctrlDesc: 'Cykliczne zadanie wskazuje rekordy po terminie retencji i uruchamia usunięcie po potwierdzeniu.', trigger: sched('monthly'), autonomy: 2,
    playbook: ['Wyznacz rekordy kandydatów po terminie retencji.', 'Usuń lub zanonimizuj je i odnotuj w rejestrze.'] },
  { d: 'hr', owner: 'hr_manager', title: 'Zatrudnienie wymaga zatwierdzenia menedżera i budżetu', sev: 'high', regulated: false,
    statement: 'Oferta pracy ani zatrudnienie nie mogą zostać zaproponowane bez zatwierdzenia przez menedżera działu oraz potwierdzenia budżetu.',
    ctrl: 'manual', ctrlDesc: 'Zadanie zatwierdzenia z dwoma podpisami (menedżer, finanse) przed wysłaniem oferty.', trigger: intent('intent.task.create'), autonomy: 1,
    playbook: ['Zbierz zatwierdzenie menedżera działu.', 'Uzyskaj potwierdzenie budżetu od finansów przed ofertą.'] },
  { d: 'hr', owner: 'hr_manager', title: 'Komplet dokumentów i szkoleń przed nadaniem dostępów', sev: 'medium', regulated: false,
    statement: 'Nowy pracownik otrzymuje dostępy do systemów dopiero po złożeniu kompletu dokumentów i ukończeniu szkoleń obowiązkowych.',
    ctrl: 'hybrid', ctrlDesc: 'Lista kontrolna onboardingu blokuje zadanie nadania dostępów do czasu jej ukończenia.', trigger: event('hr.employee.onboarding_started'), autonomy: 2,
    playbook: ['Zweryfikuj komplet dokumentów pracownika.', 'Potwierdź ukończenie szkoleń i dopiero zleć dostępy.'] },
  // Sprzedaż
  { d: 'sales', owner: 'head_of_sales', title: 'Rabat ponad limit wymaga zatwierdzenia', sev: 'high', regulated: false,
    statement: 'Rabat przekraczający limit przypisany do roli handlowca wymaga zatwierdzenia przełożonego przed wysłaniem oferty.',
    ctrl: 'automated', ctrlDesc: 'Kalkulator oferty porównuje rabat z limitem roli i blokuje wysyłkę bez zatwierdzenia.', trigger: intent('intent.email.draft_new'), autonomy: 1,
    playbook: ['Oblicz rabat względem limitu roli.', 'Skieruj ofertę do zatwierdzenia przełożonego, jeśli limit jest przekroczony.'] },
  { d: 'sales', owner: 'head_of_sales', title: 'Zgoda marketingowa przed kontaktem handlowym', sev: 'critical', regulated: true,
    statement: 'Kontakt handlowy z osobą fizyczną wymaga ważnej zgody marketingowej; brak zgody oznacza zakaz wysyłki wiadomości ofertowej.',
    ctrl: 'automated', ctrlDesc: 'Przed szkicem wiadomości sprawdzany jest rejestr zgód; brak zgody odrzuca intencję.', trigger: intent('intent.email.draft_new'), autonomy: 1,
    playbook: ['Sprawdź zgodę kontaktu w rejestrze zgód.', 'Przy braku zgody odrzuć szkic i zaproponuj pozyskanie zgody.'] },
  { d: 'sales', owner: 'head_of_sales', title: 'Oferta ma wersję, datę i termin ważności', sev: 'medium', regulated: false,
    statement: 'Każda oferta handlowa zawiera numer wersji, datę wystawienia oraz termin ważności, a zmiana warunków tworzy nową wersję.',
    ctrl: 'automated', ctrlDesc: 'Walidator oferty odrzuca dokument bez wersji, daty lub terminu ważności.', trigger: event('sales.offer.created'), autonomy: 2,
    playbook: ['Nadaj ofercie numer wersji i datę.', 'Ustaw termin ważności i zapisz poprzednią wersję w historii.'] },
  // Marketing
  { d: 'marketing', owner: 'cmo', title: 'Przegląd treści przed publikacją', sev: 'high', regulated: false,
    statement: 'Treść marketingowa jest publikowana dopiero po przeglądzie człowieka pod kątem zgodności z marką, faktami i prawem.',
    ctrl: 'manual', ctrlDesc: 'Publikacja jest zablokowana do czasu oznaczenia treści jako zrecenzowanej przez człowieka.', trigger: event('marketing.content.ready'), autonomy: 1,
    playbook: ['Skieruj treść do recenzenta z listą kontrolną.', 'Opublikuj po zatwierdzeniu i zapisz recenzenta w audycie.'] },
  { d: 'marketing', owner: 'cmo', title: 'Zgody i rezygnacje uwzględnione w każdej wysyłce', sev: 'critical', regulated: true,
    statement: 'Każda wysyłka masowa uwzględnia aktualne zgody oraz rezygnacje z subskrypcji, a odbiorcy bez zgody są wykluczeni z listy.',
    ctrl: 'automated', ctrlDesc: 'Lista odbiorców jest filtrowana rejestrem zgód i rezygnacji bezpośrednio przed wysyłką.', trigger: intent('intent.email.draft_new'), autonomy: 1,
    playbook: ['Odśwież rejestr rezygnacji przed wysyłką.', 'Wyklucz odbiorców bez zgody i zapisz liczbę wykluczeń.'] },
  { d: 'marketing', owner: 'cmo', title: 'Kampania ma budżet i mierzalny cel', sev: 'medium', regulated: false,
    statement: 'Kampania nie może zostać uruchomiona bez zatwierdzonego budżetu oraz mierzalnego celu z terminem oceny wyników.',
    ctrl: 'manual', ctrlDesc: 'Karta kampanii wymaga pól budżetu i celu przed zmianą statusu na aktywną.', trigger: event('marketing.campaign.launch_requested'), autonomy: 2,
    playbook: ['Uzupełnij kartę kampanii o budżet i cel.', 'Wyznacz datę oceny wyników i właściciela.'] },
  // Obsługa klienta
  { d: 'customer_support', owner: 'support_lead', title: 'Dane osobowe w zgłoszeniach tylko dla uprawnionych', sev: 'high', regulated: true,
    statement: 'Dane osobowe zawarte w zgłoszeniach klientów są dostępne wyłącznie dla osób i agentów z uprawnieniem do obsługi danego zgłoszenia.',
    ctrl: 'automated', ctrlDesc: 'Kontrola dostępu do zgłoszeń wg roli, a odczyty danych osobowych trafiają do audytu.', trigger: event('support.ticket.accessed'), autonomy: 2,
    playbook: ['Zweryfikuj uprawnienie do zgłoszenia przed odczytem.', 'Zapisz odczyt danych osobowych w dzienniku audytu.'] },
  { d: 'customer_support', owner: 'support_lead', title: 'Refundacje wymagają zatwierdzenia', sev: 'high', regulated: false,
    statement: 'Zwrot środków klientowi wymaga zatwierdzenia przez uprawnioną osobę; agent może jedynie przygotować propozycję refundacji.',
    ctrl: 'hybrid', ctrlDesc: 'Propozycja refundacji trafia do inboxu zatwierdzeń z kwotą i uzasadnieniem.', trigger: intent('intent.payment.prepare'), autonomy: 1,
    playbook: ['Przygotuj propozycję z kwotą i podstawą zwrotu.', 'Po zatwierdzeniu przekaż do realizacji w finansach.'] },
  { d: 'customer_support', owner: 'support_lead', title: 'Zgłoszenie ma kategorię i termin reakcji', sev: 'medium', regulated: false,
    statement: 'Każde zgłoszenie otrzymuje kategorię oraz termin pierwszej reakcji zgodny z priorytetem, a przekroczenie terminu uruchamia eskalację.',
    ctrl: 'automated', ctrlDesc: 'System nadaje kategorię i termin, a zadanie dzienne wykrywa zgłoszenia po terminie.', trigger: sched('daily'), autonomy: 3,
    playbook: ['Nadaj kategorię i priorytet zgłoszeniu.', 'Eskaluj zgłoszenia, które przekroczyły termin reakcji.'] },
  // Operacje
  { d: 'operations', owner: 'coo', title: 'Zmiana harmonogramu poza planem wymaga zgody kierownika', sev: 'medium', regulated: false,
    statement: 'Zmiana harmonogramu pracy lub dostaw poza zatwierdzonym planem wymaga zgody kierownika odpowiedzialnego za proces.',
    ctrl: 'manual', ctrlDesc: 'Zadanie zmiany harmonogramu wymaga zatwierdzenia kierownika przed wprowadzeniem zmiany.', trigger: intent('intent.task.create'), autonomy: 2,
    playbook: ['Opisz zmianę i jej wpływ na plan.', 'Uzyskaj zgodę kierownika przed wdrożeniem.'] },
  { d: 'operations', owner: 'coo', title: 'Dostęp do zasobów wg ról i lokalizacji', sev: 'high', regulated: false,
    statement: 'Dostęp do zasobów operacyjnych jest nadawany według roli i lokalizacji, a nadmiarowe uprawnienia są cofane podczas przeglądu.',
    ctrl: 'hybrid', ctrlDesc: 'Kwartalny przegląd uprawnień porównuje dostęp z rolą i lokalizacją pracownika.', trigger: sched('quarterly'), autonomy: 2,
    playbook: ['Zestaw aktualne uprawnienia z rolami i lokalizacjami.', 'Cofnij nadmiarowe dostępy i odnotuj zmiany.'] },
  { d: 'operations', owner: 'coo', title: 'Odchylenie ma przyczynę, właściciela i termin', sev: 'medium', regulated: false,
    statement: 'Każde odchylenie od planu operacyjnego ma opisaną przyczynę, wyznaczonego właściciela oraz termin usunięcia.',
    ctrl: 'manual', ctrlDesc: 'Rejestr odchyleń wymaga wypełnienia przyczyny, właściciela i terminu przy zgłoszeniu.', trigger: event('operations.deviation.reported'), autonomy: 3,
    playbook: ['Zarejestruj przyczynę odchylenia.', 'Przypisz właściciela i termin usunięcia, a po terminie eskaluj.'] },
  // IT
  { d: 'it', owner: 'cto', title: 'Wdrożenie produkcyjne po akceptacji człowieka', sev: 'critical', regulated: false,
    statement: 'Wdrożenie na środowisko produkcyjne następuje wyłącznie po jawnej akceptacji człowieka, a agent nie wdraża samodzielnie.',
    ctrl: 'hybrid', ctrlDesc: 'Pipeline wdrożeniowy wymaga zatwierdzenia przez człowieka przed krokiem produkcyjnym.', trigger: event('it.deploy.production_requested'), autonomy: 1,
    playbook: ['Przedstaw zakres zmian i wyniki bramki jakości.', 'Wdróż dopiero po akceptacji człowieka i zapisz decyzję.'] },
  { d: 'it', owner: 'cto', title: 'Dane osobowe wg zasady najmniejszych uprawnień', sev: 'high', regulated: true,
    statement: 'Dostęp do danych osobowych w systemach IT ogranicza się do minimum niezbędnego do zadań, z rejestrowaniem każdego dostępu.',
    ctrl: 'automated', ctrlDesc: 'Role w systemach są ograniczone do minimum, a dostęp do danych osobowych jest audytowany.', trigger: event('it.access.pii_requested'), autonomy: 2,
    playbook: ['Nadaj tylko uprawnienia wymagane do zadania.', 'Cofnij dostęp po zakończeniu zadania i zapisz w audycie.'] },
  { d: 'it', owner: 'cto', title: 'Incydent ma zgłoszenie i właściciela', sev: 'high', regulated: false,
    statement: 'Każdy incydent bezpieczeństwa lub dostępności ma zgłoszenie w systemie zadań oraz wyznaczonego właściciela do zamknięcia.',
    ctrl: 'hybrid', ctrlDesc: 'Wykrycie incydentu tworzy zgłoszenie z właścicielem, a otwarte incydenty są raportowane codziennie.', trigger: event('it.incident.detected'), autonomy: 3,
    playbook: ['Utwórz zgłoszenie incydentu i przypisz właściciela.', 'Zamknij je po usunięciu przyczyny i opisaniu wniosków.'] },
  // Zgodność
  { d: 'compliance', owner: 'compliance_officer', title: 'Rejestr czynności przetwarzania danych jest aktualny', sev: 'high', regulated: true,
    statement: 'Rejestr czynności przetwarzania danych osobowych jest aktualizowany po każdej zmianie procesu i przeglądany co najmniej raz w roku.',
    ctrl: 'manual', ctrlDesc: 'Kwartalne przypomnienie o przeglądzie rejestru z listą procesów zmienionych w okresie.', trigger: sched('quarterly'), autonomy: 2,
    playbook: ['Zestaw procesy zmienione od ostatniego przeglądu.', 'Zaktualizuj rejestr i potwierdź przegląd przez inspektora.'] },
  { d: 'compliance', owner: 'compliance_officer', title: 'Zgłoszenia nieprawidłowości są poufne i terminowe', sev: 'critical', regulated: true,
    statement: 'Zgłoszenia nieprawidłowości są traktowane jako poufne, potwierdzane i rozpatrywane w ustawowych terminach bez ujawniania zgłaszającego.',
    ctrl: 'hybrid', ctrlDesc: 'Kanał zgłoszeń ogranicza dostęp, a licznik terminów ostrzega przed przekroczeniem.', trigger: event('compliance.whistle.received'), autonomy: 1,
    playbook: ['Potwierdź przyjęcie zgłoszenia w wymaganym terminie.', 'Ogranicz krąg osób i rozpatrz sprawę bez ujawniania tożsamości zgłaszającego.'] },
  { d: 'compliance', owner: 'compliance_officer', title: 'Zmiana reguły zgodności wymaga zatwierdzenia człowieka', sev: 'critical', regulated: true,
    statement: 'Dodanie, zmiana lub wyłączenie reguły zgodności wymaga zatwierdzenia człowieka z uprawnieniem, a agent nie zmienia reguł samodzielnie.',
    ctrl: 'manual', ctrlDesc: 'Zmiana reguły tworzy nową wersję w statusie szkicu do czasu zatwierdzenia przez człowieka.', trigger: event('compliance.rule.change_requested'), autonomy: 1,
    playbook: ['Zapisz zmianę jako nową wersję w statusie szkicu.', 'Skieruj ją do zatwierdzenia przez uprawnionego człowieka.'] },
  // Prawny
  { d: 'legal', owner: 'general_counsel', title: 'Umowy po przeglądzie prawnika lub wg wzorca', sev: 'critical', regulated: true,
    statement: 'Umowa może zostać zawarta wyłącznie po przeglądzie prawnika albo przy użyciu zatwierdzonego wzorca bez odstępstw.',
    ctrl: 'manual', ctrlDesc: 'Rejestr umów oznacza przegląd lub wzorzec, a umowa bez oznaczenia nie trafia do podpisu.', trigger: event('legal.contract.signature_requested'), autonomy: 1,
    playbook: ['Sprawdź, czy umowa opiera się na zatwierdzonym wzorcu.', 'Przy odstępstwach skieruj umowę do przeglądu prawnika.'] },
  { d: 'legal', owner: 'general_counsel', title: 'Terminy prawne w kalendarzu z przypomnieniem', sev: 'high', regulated: true,
    statement: 'Terminy prawne i umowne (wypowiedzenia, odnowienia, odpowiedzi) są wpisywane do kalendarza z przypomnieniem z wyprzedzeniem.',
    ctrl: 'automated', ctrlDesc: 'Terminy z umów trafiają do kalendarza, a zadanie dzienne wysyła przypomnienia.', trigger: sched('daily'), autonomy: 2,
    playbook: ['Wpisz termin do kalendarza z przypomnieniem.', 'Wyślij przypomnienie właścicielowi z wyprzedzeniem.'] },
  { d: 'legal', owner: 'general_counsel', title: 'Agent AI nie udziela porad prawnych', sev: 'critical', regulated: true,
    statement: 'Agent AI nie udziela porad prawnych; odpowiedzi w sprawach prawnych mają charakter informacyjny i kierują do prawnika.',
    ctrl: 'hybrid', ctrlDesc: 'Odpowiedzi w tematach prawnych zawierają zastrzeżenie, a przegląd próbki sprawdza zgodność.', trigger: intent('intent.email.draft_reply'), autonomy: 1,
    playbook: ['Oznacz odpowiedź jako informacyjną, nie poradę.', 'Skieruj użytkownika do prawnika w sprawach wymagających opinii.'] },
  // Zakupy
  { d: 'procurement', owner: 'procurement_lead', title: 'Zakup powyżej progu wymaga zatwierdzenia człowieka', sev: 'critical', regulated: false,
    statement: 'Zamówienie lub płatność dostawcy powyżej progu wymaga zatwierdzenia człowieka; agent przygotowuje wyłącznie szkic zamówienia.',
    ctrl: 'automated', ctrlDesc: 'Policy-engine porównuje kwotę z progiem i kieruje szkic do inboxu zatwierdzeń.', trigger: intent('intent.payment.prepare'), autonomy: 1,
    playbook: ['Przygotuj szkic zamówienia z kwotą i dostawcą.', 'Uzyskaj zatwierdzenie człowieka przed wysłaniem.'] },
  { d: 'procurement', owner: 'procurement_lead', title: 'Weryfikacja nowego dostawcy przed pierwszą płatnością', sev: 'high', regulated: true,
    statement: 'Nowy dostawca jest zweryfikowany (dane rejestrowe, rachunek bankowy, status podatnika) przed pierwszą płatnością.',
    ctrl: 'hybrid', ctrlDesc: 'Karta dostawcy wymaga wyniku weryfikacji, a płatność bez niej jest blokowana.', trigger: event('procurement.vendor.first_payment_requested'), autonomy: 1,
    playbook: ['Zweryfikuj dane rejestrowe i rachunek bankowy dostawcy.', 'Odblokuj płatność dopiero po zapisaniu wyniku weryfikacji.'] },
  { d: 'procurement', owner: 'procurement_lead', title: 'Zgodność z umową ramową lub porównaniem ofert', sev: 'medium', regulated: false,
    statement: 'Zakup jest realizowany zgodnie z umową ramową albo na podstawie porównania co najmniej kilku ofert zapisanego w dokumentacji.',
    ctrl: 'manual', ctrlDesc: 'Zamówienie wymaga wskazania umowy ramowej lub załączenia porównania ofert.', trigger: event('procurement.order.created'), autonomy: 2,
    playbook: ['Wskaż umowę ramową obejmującą zakup.', 'Bez umowy dołącz porównanie ofert do zamówienia.'] },
];

const GOLDEN_APPROVER = 'ai:claude-sonnet-5-5';
const GOLDEN_APPROVED_AT = '2026-12-02';

const counters = new Map<Department, number>();
function toRule(r: Row): GoldenRule {
  const n = (counters.get(r.d) ?? 0) + 1;
  counters.set(r.d, n);
  return {
    id: `GR-${DEPARTMENT_CODES[r.d]}-${String(n).padStart(3, '0')}`,
    department: r.d, title: r.title, statement: r.statement, severity: r.sev, owner: r.owner,
    control: { kind: r.ctrl, description: r.ctrlDesc }, trigger: r.trigger, maxAutonomy: r.autonomy,
    status: 'approved', approvedBy: GOLDEN_APPROVER, approvedAt: GOLDEN_APPROVED_AT, regulated: r.regulated,
    playbook: r.playbook, reviewDueAt: '2027-03-01', version: 1, history: [],
  };
}

export const GOLDEN_RULES_CATALOG: GoldenRulesCatalog = GoldenRulesCatalogSchema.parse({
  catalogVersion: 1,
  rules: ROWS.map(toRule),
});
