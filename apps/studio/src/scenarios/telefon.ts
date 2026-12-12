import type { Scenario } from '../engine/types';

// Scenariusz: pilne zgłoszenie klienta przez SMS (dane syntetyczne, firma Lumera).
const telefon: Scenario = {
  id: 'telefon',
  title: 'Pilne zgłoszenie przez SMS: agent obsługuje i eskaluje',
  durationMs: 34000,
  agents: [
    { id: 'bruno', name: 'Agent Obsługi Bruno', role: 'obsluga', emoji: '🎧' },
    { id: 'iwo', name: 'Agent ERP Iwo', role: 'it', emoji: '🗄️' },
    { id: 'zofia', name: 'Agent Sprzedaży Zofia', role: 'sprzedaz', emoji: '💼' },
    { id: 'tomasz', name: 'Tomasz Lis', role: 'zarzad', emoji: '👨‍💼' },
    { id: 'klient', name: 'Klient Halvar Sp.', role: 'obsluga', emoji: '🏢' },
  ],
  events: [
    { t: 0, type: 'caption', text: 'Lumera: klient pisze SMS-em, że dostawa się opóźnia' },
    { t: 300, type: 'metric', key: 'zgloszenia', value: 0 },
    { t: 300, type: 'metric', key: 'rozwiazane', value: 0 },
    { t: 800, type: 'message', from: 'klient', to: 'bruno', channel: 'sms', text: 'Dzień dobry, zamówienie ZK/0412 miało być dziś. Montaż jutro, kiedy dojedzie dostawa?' },
    { t: 1100, type: 'metric', key: 'zgloszenia', value: 1 },
    { t: 1800, type: 'status', agent: 'bruno', status: 'thinking', note: 'Czytam zgłoszenie' },
    { t: 2800, type: 'tool', agent: 'bruno', tool: 'sms.analizuj', args: 'wiadomosc="SMS-0092"', result: 'Pilne, zamówienie ZK/0412, opóźnienie dostawy', durationMs: 1400 },
    { t: 4800, type: 'message', from: 'bruno', to: 'iwo', channel: 'nats', text: 'Iwo, gdzie jest dostawa do ZK/0412 i kiedy dojedzie?' },
    { t: 5600, type: 'status', agent: 'iwo', status: 'working', note: 'Sprawdzam status dostawy' },
    { t: 6400, type: 'tool', agent: 'iwo', tool: 'erp.status_dostawy', args: 'zamowienie="ZK/0412"', result: 'Przewoźnik zgłasza opóźnienie, nowy termin jutro rano', durationMs: 1700 },
    { t: 8400, type: 'message', from: 'iwo', to: 'bruno', channel: 'nats', text: 'Opóźnienie u przewoźnika. Nowy termin jutro rano, montaż przesuwa się o pół dnia.' },
    { t: 9400, type: 'caption', text: 'Agent sam sprawdza stan w ERP, zanim odpowie klientowi' },
    { t: 9800, type: 'message', from: 'bruno', to: 'zofia', channel: 'nats', text: 'Zofia, klient Halvar jest ważny. Czy możemy zaproponować wcześniejszy montaż części?' },
    { t: 10800, type: 'tool', agent: 'zofia', tool: 'crm.sprawdz_klienta', args: 'klient="Halvar"', result: 'Klient stały, priorytet wysoki', durationMs: 1300 },
    { t: 12800, type: 'message', from: 'zofia', to: 'bruno', channel: 'nats', text: 'Tak, dziewięć sztuk jest na miejscu. Możemy zacząć montaż jutro od dziewięciu.' },
    { t: 14000, type: 'status', agent: 'bruno', status: 'working', note: 'Przygotowuję odpowiedź SMS' },
    { t: 14800, type: 'draft', agent: 'bruno', title: 'SMS do klienta', typingMsPerChar: 30, body: 'Dzień dobry, dostawa dojedzie jutro rano. Zaczniemy montaż od dziewięciu sztuk, resztę dokończymy po komplecie. Przepraszamy za zamieszanie.' },
    { t: 20500, type: 'status', agent: 'bruno', status: 'waiting_human', note: 'Zmiana terminu wymaga akceptacji' },
    { t: 20700, type: 'message', from: 'bruno', to: 'tomasz', channel: 'sms', text: 'Tomasz, proponuję klientowi montaż częściowy od jutra. Akceptujesz?' },
    { t: 20900, type: 'caption', text: 'Zmianę terminu zatwierdza człowiek' },
    { t: 23500, type: 'message', from: 'tomasz', to: 'bruno', channel: 'human', text: 'Akceptuję. Wysyłaj.' },
    { t: 25000, type: 'approval', agent: 'bruno', human: 'Tomasz Lis', decision: 'approved', note: 'Montaż częściowy' },
    { t: 25400, type: 'status', agent: 'bruno', status: 'working', note: 'Wysyłam SMS' },
    { t: 26200, type: 'tool', agent: 'bruno', tool: 'sms.wyslij', args: 'do="klient-halvar"', result: 'SMS wysłany', durationMs: 1000 },
    { t: 27800, type: 'message', from: 'bruno', to: 'klient', channel: 'sms', text: 'Dostawa jutro rano, montaż zaczynamy od dziewięciu sztuk. Przepraszamy za opóźnienie.' },
    { t: 29200, type: 'message', from: 'klient', to: 'bruno', channel: 'sms', text: 'Dziękuję, to nam odpowiada.' },
    { t: 29500, type: 'metric', key: 'rozwiazane', value: 1 },
    { t: 30200, type: 'status', agent: 'bruno', status: 'done', note: 'Zgłoszenie zamknięte' },
    { t: 31500, type: 'caption', text: 'AI Company OS: zgłoszenie z SMS-a rozwiązane w pół minuty' },
  ],
};

export default telefon;
