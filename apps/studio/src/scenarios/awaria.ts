import type { Scenario } from '../engine/types';

// Scenariusz: awaria integracji i samoodtworzenie (dane syntetyczne, firma Lumera).
const awaria: Scenario = {
  id: 'awaria',
  title: 'Awaria integracji: agent wykrywa, izoluje i odtwarza',
  durationMs: 36000,
  agents: [
    { id: 'iwo', name: 'Agent ERP Iwo', role: 'it', emoji: '🗄️' },
    { id: 'ola', name: 'Agent Księgowości Ola', role: 'ksiegowosc', emoji: '🧾' },
    { id: 'kamil', name: 'Agent Compliance Kamil', role: 'compliance', emoji: '🛡️' },
    { id: 'marta', name: 'Marta Wrona', role: 'zarzad', emoji: '👩‍💼' },
  ],
  events: [
    { t: 0, type: 'caption', text: 'Lumera: integracja z ERP przestaje odpowiadać' },
    { t: 300, type: 'metric', key: 'incydenty', value: 0 },
    { t: 300, type: 'metric', key: 'odtworzone', value: 0 },
    { t: 900, type: 'status', agent: 'iwo', status: 'working', note: 'Cykliczny import z ERP' },
    { t: 1800, type: 'tool', agent: 'iwo', tool: 'erp.pobierz_zmiany', args: 'od="ostatni_znacznik"', result: 'Błąd: przekroczono czas odpowiedzi', durationMs: 2200 },
    { t: 4200, type: 'metric', key: 'incydenty', value: 1 },
    { t: 4300, type: 'status', agent: 'iwo', status: 'thinking', note: 'Ponawiam z opóźnieniem' },
    { t: 5200, type: 'tool', agent: 'iwo', tool: 'erp.pobierz_zmiany', args: 'ponowienie=2', result: 'Błąd: ERP niedostępny', durationMs: 1800 },
    { t: 7300, type: 'message', from: 'iwo', to: 'ola', channel: 'nats', text: 'Ola, ERP nie odpowiada. Wstrzymuję księgowanie nowych dokumentów, nic nie ginie, kolejka czeka.' },
    { t: 8300, type: 'status', agent: 'ola', status: 'working', note: 'Wstrzymuję księgowanie' },
    { t: 9000, type: 'tool', agent: 'ola', tool: 'kolejka.wstrzymaj', args: 'temat="ksiegowanie"', result: 'Kolejka wstrzymana, 14 dokumentów czeka', durationMs: 1200 },
    { t: 10800, type: 'message', from: 'iwo', to: 'kamil', channel: 'nats', text: 'Kamil, zgłoś incydent. Przerwa w imporcie, brak utraty danych.' },
    { t: 11800, type: 'tool', agent: 'kamil', tool: 'audyt.zapisz_incydent', args: 'typ="przerwa_integracji"', result: 'Incydent zapisany w dzienniku audytu', durationMs: 1300 },
    { t: 13500, type: 'message', from: 'iwo', to: 'marta', channel: 'sms', text: 'Marta, integracja z ERP nie działa. Dokumenty są bezpieczne w kolejce. Daję znać, gdy wróci.' },
    { t: 14500, type: 'caption', text: 'Człowiek dostaje krótką informację, bez alarmu' },
    { t: 16500, type: 'status', agent: 'iwo', status: 'working', note: 'Sprawdzam dostępność ERP' },
    { t: 17500, type: 'tool', agent: 'iwo', tool: 'erp.ping', args: 'proba=3', result: 'ERP odpowiada', durationMs: 1400 },
    { t: 19500, type: 'tool', agent: 'iwo', tool: 'erp.pobierz_zmiany', args: 'od="ostatni_znacznik"', result: 'Pobrano 14 zmian, bez duplikatów', durationMs: 2000 },
    { t: 22000, type: 'message', from: 'iwo', to: 'ola', channel: 'nats', text: 'Ola, ERP wrócił. Wznów księgowanie, zaległe czternaście dokumentów jest gotowe.' },
    { t: 23000, type: 'status', agent: 'ola', status: 'working', note: 'Wznawiam księgowanie' },
    { t: 23800, type: 'tool', agent: 'ola', tool: 'kolejka.wznow', args: 'temat="ksiegowanie"', result: 'Zaksięgowano 14 dokumentów', durationMs: 2400 },
    { t: 26500, type: 'metric', key: 'odtworzone', value: 14 },
    { t: 26800, type: 'draft', agent: 'kamil', title: 'Raport incydentu', typingMsPerChar: 22, body: 'Przyczyna: chwilowa niedostępność ERP.\nSkutek: opóźnienie księgowania 14 dokumentów.\nUtrata danych: brak.\nDziałanie: automatyczne wstrzymanie i wznowienie.' },
    { t: 33000, type: 'status', agent: 'kamil', status: 'done', note: 'Raport gotowy' },
    { t: 33200, type: 'message', from: 'kamil', to: 'marta', channel: 'email', text: 'Marta, raport incydentu w załączeniu. Wszystko odtworzone automatycznie.' },
    { t: 34200, type: 'status', agent: 'iwo', status: 'done', note: 'Integracja działa' },
    { t: 34800, type: 'caption', text: 'AI Company OS: awaria bez utraty danych i bez nocnych telefonów' },
  ],
};

export default awaria;
