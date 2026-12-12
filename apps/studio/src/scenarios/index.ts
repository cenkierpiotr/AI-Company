import type { Scenario } from '../engine/types';
import ksef from './ksef';
import oferta from './oferta';
import awaria from './awaria';
import rodo from './rodo';
import telefon from './telefon';
import zakupy from './zakupy';
import windykacja from './windykacja';
import hr from './hr';
import wsparcie from './wsparcie';
import audyt from './audyt';
import marketing from './marketing';

// Scenariusz demonstracyjny; właściwe scenariusze dodają inne moduły i rejestrują je tutaj.
export const demoScenario: Scenario = {
  id: 'demo',
  title: 'Demonstracja AI Company OS',
  durationMs: 12000,
  agents: [
    { id: 'ola', name: 'Agent Księgowości Ola', role: 'ksiegowosc', emoji: '🧾' },
    { id: 'marek', name: 'Agent Sprzedaży Marek', role: 'sprzedaz', emoji: '💼' },
  ],
  events: [
    { t: 0, type: 'caption', text: 'Klient wysyła zapytanie o fakturę' },
    { t: 500, type: 'status', agent: 'marek', status: 'thinking' },
    { t: 1500, type: 'message', from: 'marek', to: 'ola', text: 'Przygotuj fakturę dla klienta.', channel: 'nats' },
    { t: 2000, type: 'status', agent: 'ola', status: 'working', note: 'Wystawiam fakturę' },
    { t: 3000, type: 'tool', agent: 'ola', tool: 'invoice.create', args: 'klient=ACME', result: 'FV/001', durationMs: 1200 },
    { t: 5000, type: 'draft', agent: 'ola', title: 'Wiadomość do klienta', body: 'Dzień dobry, w załączeniu przesyłamy fakturę.', typingMsPerChar: 40 },
    { t: 8000, type: 'status', agent: 'ola', status: 'waiting_human', note: 'Czeka na akceptację' },
    { t: 9000, type: 'approval', agent: 'ola', human: 'Anna', decision: 'approved' },
    { t: 9500, type: 'status', agent: 'ola', status: 'done' },
    { t: 10000, type: 'metric', key: 'faktury', value: 1 },
  ],
};

export const scenarios: Scenario[] = [ksef, oferta, telefon, rodo, awaria, zakupy, windykacja, hr, wsparcie, audyt, marketing, demoScenario];
