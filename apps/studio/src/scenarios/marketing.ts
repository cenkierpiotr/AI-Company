import type { Scenario } from '../engine/types';

// Scenariusz: marketing i leadgen (wizja produktu, w core jest tylko szkic copywritera leadgen).
const marketing: Scenario = {
  id: 'marketing',
  title: 'Marketing: od pomysłu na kampanię do wysyłki',
  durationMs: 34000,
  agents: [
    { id: 'cmo', name: 'Agent Marketingu Mia', role: 'marketing', emoji: '📣' },
    { id: 'zofia', name: 'Agent Sprzedaży Zofia', role: 'sprzedaz', emoji: '💼' },
    { id: 'kamil', name: 'Agent Compliance Kamil', role: 'compliance', emoji: '🛡️' },
    { id: 'tomasz', name: 'Tomasz Lis', role: 'zarzad', emoji: '👨‍💼' },
    { id: 'odbiorcy', name: 'Odbiorcy kampanii', role: 'zewnetrzny', emoji: '👥' },
  ],
  events: [
    { t: 0, type: 'caption', text: 'Lumera: nowa kampania dla klientów przemysłowych' },
    { t: 300, type: 'metric', key: 'kampanie', value: 0 },
    { t: 300, type: 'metric', key: 'odpowiedzi', value: 0 },
    { t: 900, type: 'message', from: 'tomasz', to: 'cmo', channel: 'human', text: 'Przygotuj kampanię e-mail o systemie dozowania dla klientów, którzy pytali w tym roku.' },
    { t: 2200, type: 'status', agent: 'cmo', status: 'working', note: 'Wybieram odbiorców' },
    { t: 3000, type: 'message', from: 'cmo', to: 'zofia', channel: 'nats', text: 'Zofia, daj listę klientów, którzy pytali o dozowanie i wyrazili zgodę na kontakt.' },
    { t: 3800, type: 'tool', agent: 'zofia', tool: 'crm.lista_ze_zgoda', args: 'temat="dozowanie"', result: '38 kontaktów ze zgodą marketingową', durationMs: 1600 },
    { t: 5800, type: 'message', from: 'zofia', to: 'cmo', channel: 'nats', text: 'Trzydzieści osiem kontaktów ze zgodą, reszta pominięta.' },
    { t: 6800, type: 'caption', text: 'Tylko osoby ze zgodą, to pilnuje system' },
    { t: 7000, type: 'metric', key: 'kampanie', value: 1 },
    { t: 7200, type: 'status', agent: 'cmo', status: 'working', note: 'Piszę wiadomość kampanii' },
    { t: 8000, type: 'draft', agent: 'cmo', title: 'Kampania: system dozowania', typingMsPerChar: 22, body: 'Temat: Mniej przestojów dzięki dokładnemu dozowaniu\nDzień dobry,\nw tym roku pytali Państwo o dozowanie.\nPrzygotowaliśmy krótki przewodnik i ofertę pilotażu.\nMożna zrezygnować z wiadomości jednym kliknięciem.' },
    { t: 15500, type: 'message', from: 'cmo', to: 'kamil', channel: 'nats', text: 'Kamil, sprawdź treść kampanii pod kątem zgód i obowiązkowych zapisów.' },
    { t: 16300, type: 'tool', agent: 'kamil', tool: 'zgodnosc.sprawdz_kampanie', args: 'kampania="dozowanie"', result: 'Zgody i wypis zgodne, brak obietnic bez pokrycia', durationMs: 1800 },
    { t: 18300, type: 'message', from: 'kamil', to: 'cmo', channel: 'nats', text: 'Treść zgodna. Można wysłać po akceptacji człowieka.' },
    { t: 19500, type: 'status', agent: 'cmo', status: 'waiting_human', note: 'Kampania czeka na akceptację' },
    { t: 19700, type: 'message', from: 'cmo', to: 'tomasz', channel: 'sms', text: 'Tomasz, kampania gotowa i sprawdzona. Wysyłamy?' },
    { t: 22500, type: 'message', from: 'tomasz', to: 'cmo', channel: 'human', text: 'Wysyłaj jutro rano.' },
    { t: 24000, type: 'approval', agent: 'cmo', human: 'Tomasz Lis', decision: 'approved', note: 'Wysyłka jutro rano' },
    { t: 24500, type: 'tool', agent: 'cmo', tool: 'mail.zaplanuj_kampanie', args: 'odbiorcy=38, termin="jutro 8:00"', result: 'Kampania zaplanowana', durationMs: 1500 },
    { t: 26500, type: 'message', from: 'cmo', to: 'odbiorcy', channel: 'email', text: 'Mniej przestojów dzięki dokładnemu dozowaniu: przewodnik i oferta pilotażu.' },
    { t: 28500, type: 'message', from: 'odbiorcy', to: 'zofia', channel: 'email', text: 'Chętnie porozmawiamy o pilotażu w przyszłym tygodniu.' },
    { t: 29500, type: 'metric', key: 'odpowiedzi', value: 1 },
    { t: 30000, type: 'message', from: 'zofia', to: 'odbiorcy', channel: 'email', text: 'Dziękujemy, odezwę się z propozycją terminów.' },
    { t: 31200, type: 'status', agent: 'cmo', status: 'done', note: 'Kampania wysłana' },
    { t: 32500, type: 'caption', text: 'AI Company OS: kampania od pomysłu do wysyłki, ze zgodami i akceptacją' },
  ],
};
export default marketing;
