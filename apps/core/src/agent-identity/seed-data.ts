import { DEFAULT_STYLE_SIMILARITY_THRESHOLD, TONES, checkStyleUniqueness, type StyleProfile } from '@acos/db';

// Generator syntetycznych tozsamosci agentow (fikcyjna firma Lumera). Czysta, deterministyczna funkcja indeksu:
// agent-0001 ma zawsze te same dane niezaleznie od liczby generowanych tozsamosci (generacja zachlanna, wylacznie "w przod").
// Brak realnych osob: imiona i nazwiska to popularne polskie wzorce, e-mail w domenie zarezerwowanej .example.

export const EMAIL_DOMAIN = 'lumera.example';
// Margines pod progiem produkcyjnym: generator odrzuca kandydatow o podobienstwie > prog - margines.
export const STYLE_MARGIN = 0.02;

export type Gender = 'K' | 'M';

const FIRST_K = ['Anna', 'Maria', 'Katarzyna', 'Małgorzata', 'Agnieszka', 'Barbara', 'Ewa', 'Krystyna', 'Magdalena', 'Elżbieta', 'Joanna', 'Aleksandra', 'Monika', 'Teresa', 'Danuta', 'Natalia', 'Karolina', 'Marta', 'Dorota', 'Beata', 'Iwona', 'Paulina', 'Justyna', 'Renata', 'Sylwia', 'Weronika', 'Julia', 'Zofia', 'Kinga', 'Patrycja', 'Halina', 'Urszula', 'Alicja', 'Olga', 'Wioletta', 'Emilia', 'Klaudia', 'Daria', 'Lidia', 'Jolanta'];
const FIRST_M = ['Piotr', 'Krzysztof', 'Andrzej', 'Tomasz', 'Jan', 'Paweł', 'Michał', 'Marcin', 'Marek', 'Grzegorz', 'Józef', 'Łukasz', 'Adam', 'Zbigniew', 'Jacek', 'Mateusz', 'Dariusz', 'Mariusz', 'Wojciech', 'Ryszard', 'Jakub', 'Rafał', 'Robert', 'Kamil', 'Sebastian', 'Artur', 'Bartosz', 'Damian', 'Szymon', 'Maciej', 'Stanisław', 'Karol', 'Filip', 'Oskar', 'Hubert', 'Dawid', 'Konrad', 'Patryk', 'Norbert', 'Leszek'];
// Nazwiska przymiotnikowe (zenskie: -ska/-cka/-dzka) i niezmienne.
const LAST_ADJ = ['Kowalski', 'Nowicki', 'Wiśniewski', 'Wójcikowski', 'Kamiński', 'Lewandowski', 'Zieliński', 'Szymański', 'Woźniacki', 'Dąbrowski', 'Kozłowski', 'Jankowski', 'Mazurski', 'Krawczyński', 'Piotrowski', 'Grabowski', 'Pawłowski', 'Michalski', 'Zawadzki', 'Jabłoński', 'Wróblewski', 'Majewski', 'Olszewski', 'Stępniewski', 'Malinowski', 'Jaworski', 'Adamczewski', 'Dudziński', 'Pawlicki', 'Górski', 'Rutkowski', 'Sikorski', 'Baranowski', 'Laskowski', 'Szewczyński', 'Tomaszewski', 'Bielecki', 'Kaczmarski', 'Chmielewski', 'Borkowski', 'Sokołowski', 'Czerwiński', 'Wysocki', 'Zalewski', 'Przybylski', 'Krajewski', 'Sadowski', 'Ostrowski'];
const LAST_FIXED = ['Nowak', 'Kowal', 'Mazur', 'Krawiec', 'Lis', 'Kruk', 'Pietrzak', 'Duda', 'Zając', 'Wilk', 'Sowa', 'Król', 'Wieczorek', 'Błaszczyk', 'Kubiak'];
const LAST_ALL = [...LAST_ADJ, ...LAST_FIXED];

function femaleSurname(m: string): string {
  return /(ski|cki|dzki)$/.test(m) ? `${m.slice(0, -1)}a` : m;
}

const FOLD: Record<string, string> = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
export const asciiFold = (s: string): string => s.toLowerCase().replace(/[ąćęłńóśźż]/g, (c) => FOLD[c] ?? c);

export interface Department {
  code: string;
  name: string;
  weight: number;
  titles: string[];
}

// Katalog dzialow na bazie (dokument roboczy, poza tym repozytorium) oraz katalogow agents/**. Wagi okreslaja udzial w populacji.
export const DEPARTMENTS: Department[] = [
  { code: 'zakupy', name: 'Zakupy (P2P)', weight: 7, titles: ['Specjalista ds. zakupów', 'Starszy specjalista ds. zakupów', 'Analityk dostawców', 'Koordynator zamówień', 'Kierownik zespołu zakupów'] },
  { code: 'ksiegowosc', name: 'Księgowość', weight: 8, titles: ['Księgowy', 'Starszy księgowy', 'Specjalista ds. VAT i JPK', 'Specjalista ds. rozrachunków', 'Główny księgowy zespołu'] },
  { code: 'finanse', name: 'Finanse i budżetowanie', weight: 6, titles: ['Analityk finansowy', 'Kontroler finansowy', 'Specjalista ds. płatności', 'Specjalista ds. budżetu', 'Kierownik controllingu'] },
  { code: 'compliance', name: 'Compliance (RODO, AI Act)', weight: 5, titles: ['Specjalista ds. zgodności', 'Analityk RODO', 'Specjalista ds. AI Act', 'Koordynator ROPA i DPIA', 'Kierownik compliance'] },
  { code: 'audyt', name: 'Audyt i bezpieczeństwo', weight: 5, titles: ['Audytor wewnętrzny', 'Specjalista ds. bezpieczeństwa informacji', 'Analityk ryzyka', 'Koordynator kontroli', 'Kierownik audytu'] },
  { code: 'it', name: 'IT i integracje', weight: 7, titles: ['Inżynier integracji', 'Administrator systemów', 'Specjalista wsparcia IT', 'Analityk systemowy', 'Kierownik zespołu IT'] },
  { code: 'sprzedaz', name: 'Sprzedaż i leadgen', weight: 9, titles: ['Handlowiec', 'Specjalista ds. ofert', 'Kwalifikator zapytań', 'Opiekun klienta kluczowego', 'Kierownik sprzedaży'] },
  { code: 'obsluga', name: 'Obsługa klienta i wsparcie', weight: 11, titles: ['Konsultant obsługi klienta', 'Starszy konsultant obsługi klienta', 'Specjalista ds. reklamacji', 'Koordynator wsparcia', 'Kierownik obsługi klienta'] },
  { code: 'marketing', name: 'Marketing i PR', weight: 7, titles: ['Specjalista ds. marketingu', 'Copywriter', 'Analityk kampanii', 'Specjalista ds. komunikacji', 'Kierownik marketingu'] },
  { code: 'hr', name: 'HR: rekrutacja i kadry', weight: 5, titles: ['Specjalista ds. rekrutacji', 'Specjalista ds. kadr', 'Specjalista ds. szkoleń', 'Koordynator urlopów i czasu pracy', 'Kierownik HR'] },
  { code: 'place', name: 'Płace', weight: 3, titles: ['Specjalista ds. płac', 'Starszy specjalista ds. płac', 'Analityk wynagrodzeń'] },
  { code: 'windykacja', name: 'Windykacja', weight: 4, titles: ['Specjalista ds. windykacji', 'Analityk należności', 'Koordynator monitoringu płatności', 'Kierownik windykacji'] },
  { code: 'logistyka', name: 'Logistyka i magazyn', weight: 6, titles: ['Specjalista ds. logistyki', 'Koordynator magazynu', 'Planista dostaw', 'Dyspozytor transportu', 'Kierownik logistyki'] },
  { code: 'prawny', name: 'Dział prawny', weight: 4, titles: ['Prawnik ds. umów', 'Specjalista ds. ugód', 'Analityk prawny', 'Kierownik działu prawnego'] },
  { code: 'urzedy', name: 'Urzędy i sprawozdawczość', weight: 3, titles: ['Specjalista ds. ZUS i JPK', 'Specjalista ds. e-Deklaracji', 'Koordynator korespondencji urzędowej'] },
  { code: 'produkcja', name: 'Produkcja i utrzymanie ruchu', weight: 4, titles: ['Planista produkcji', 'Technolog', 'Koordynator utrzymania ruchu', 'Kierownik produkcji'] },
  { code: 'jakosc', name: 'Jakość, BHP i ESG', weight: 4, titles: ['Specjalista ds. jakości', 'Specjalista ds. BHP', 'Analityk ESG', 'Kierownik systemów zarządzania'] },
  { code: 'projekty', name: 'Projekty i PMO', weight: 4, titles: ['Kierownik projektu', 'Analityk biznesowy', 'Koordynator PMO', 'Scrum master'] },
  { code: 'strategia', name: 'Strategia, zarząd i relacje inwestorskie', weight: 2, titles: ['Analityk strategiczny', 'Specjalista ds. relacji inwestorskich', 'Sekretarz zarządu'] },
  { code: 'badania', name: 'Badania i rozwój, wiedza, BI', weight: 4, titles: ['Analityk BI', 'Specjalista ds. zarządzania wiedzą', 'Inżynier badań i rozwoju', 'Kierownik zespołu analiz'] },
];

// Rozklad miedzy dzialy: gladkie wazone round-robin (najwiekszy niedobor wygrywa). Prefiksowo stabilny wzgledem N.
export function departmentSequence(count: number): Department[] {
  const total = DEPARTMENTS.reduce((s, d) => s + d.weight, 0);
  const given = new Map<string, number>(DEPARTMENTS.map((d) => [d.code, 0]));
  const out: Department[] = [];
  for (let i = 1; i <= count; i++) {
    let best = DEPARTMENTS[0]!;
    let bestDef = -Infinity;
    for (const d of DEPARTMENTS) {
      const def = (d.weight / total) * i - given.get(d.code)!;
      if (def > bestDef + 1e-12) {
        best = d;
        bestDef = def;
      }
    }
    given.set(best.code, given.get(best.code)! + 1);
    out.push(best);
  }
  return out;
}

// Pule cech i zwrotow stylu. Przestrzen: 5 tonow x 19 formalnosci x 25 dlugosci x C(30,3) x C(36,2) kombinacji.
export const TRAIT_POOL = ['rzeczowy', 'uprzejmy', 'dokładny', 'zwięzły', 'empatyczny', 'konkretny', 'cierpliwy', 'analityczny', 'proaktywny', 'ostrożny', 'rzetelny', 'bezpośredni', 'dyplomatyczny', 'metodyczny', 'wyważony', 'energiczny', 'spokojny', 'zorientowany na proces', 'zorientowany na klienta', 'precyzyjny', 'wspierający', 'asertywny', 'przejrzysty', 'sumienny', 'elastyczny', 'systematyczny', 'otwarty', 'stanowczy', 'pragmatyczny', 'wnikliwy'];
export const PHRASE_POOL = ['dziękuję za wiadomość', 'proszę o potwierdzenie', 'zgodnie z ustaleniami', 'uprzejmie informuję', 'w nawiązaniu do rozmowy', 'z poważaniem', 'pozdrawiam serdecznie', 'proszę o uzupełnienie danych', 'doprecyzuję poniżej', 'przesyłam w załączeniu', 'sprawdzę i wrócę z odpowiedzią', 'dla porządku podsumuję', 'zaproponuję dwa warianty', 'proszę o akceptację', 'do końca dnia roboczego', 'daję znać, że sprawa w toku', 'zwracam uwagę na termin', 'jeśli to wygodne, umówmy krótki call', 'potrzebuję jednej decyzji', 'odpowiadam punkt po punkcie', 'w razie pytań jestem do dyspozycji', 'dziękuję za cierpliwość', 'wracam do tematu', 'oto krótkie podsumowanie', 'proszę traktować to jako szkic', 'wymaga zatwierdzenia człowieka', 'oznaczam jako pilne', 'zamykam temat po potwierdzeniu', 'na ten moment brak blokad', 'dołączam źródło danych', 'jest to zgodne z procedurą', 'proszę o weryfikację kwot', 'rekomenduję następny krok', 'na wszelki wypadek dopytam', 'sprawa jest po mojej stronie', 'przekazuję do właściwego działu'];

// Prosty deterministyczny PRNG (mulberry32).
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(r: () => number, pool: readonly T[], n: number): T[] {
  const idx = pool.map((_, i) => i);
  const out: T[] = [];
  for (let k = 0; k < n; k++) out.push(pool[idx.splice(Math.floor(r() * idx.length), 1)[0]!]!);
  return out;
}

const MAX_ATTEMPTS = 400;

// Generuje style zachlannie w kolejnosci indeksow: kandydat deterministyczny (ziarno = indeks, proba), przyjety gdy
// podobienstwo do wszystkich wczesniejszych <= prog - margines. Wynik zalezy tylko od kolejnosci, nie od N.
export function generateStyles(count: number, roleCodes: string[], threshold = DEFAULT_STYLE_SIMILARITY_THRESHOLD): StyleProfile[] {
  const accepted: { identityId: string; style: StyleProfile }[] = [];
  const limit = threshold - STYLE_MARGIN;
  for (let i = 0; i < count; i++) {
    let chosen: StyleProfile | undefined;
    for (let attempt = 0; attempt < MAX_ATTEMPTS && !chosen; attempt++) {
      const r = rng((i + 1) * 7919 + attempt * 104729);
      const cand: StyleProfile = {
        roleCode: roleCodes[i]!,
        tone: TONES[Math.floor(r() * TONES.length)]!,
        traits: pick(r, TRAIT_POOL, 3),
        phrases: pick(r, PHRASE_POOL, 2),
        formality: Math.round((0.05 + Math.floor(r() * 19) * 0.05) * 100) / 100,
        avgSentenceWords: 8 + Math.floor(r() * 25),
      };
      if (checkStyleUniqueness(cand, accepted, limit).length === 0) chosen = cand;
    }
    if (!chosen) throw new Error(`Nie udało się wygenerować unikalnego stylu dla indeksu ${i + 1} (przestrzeń cech wyczerpana).`);
    accepted.push({ identityId: String(i), style: chosen });
  }
  return accepted.map((a) => a.style);
}

export interface SyntheticIdentity {
  /** Etykieta stabilna, np. agent-0001 */
  label: string;
  gender: Gender;
  firstName: string;
  lastName: string;
  email: string;
  department: Department;
  jobTitle: string;
  style: StyleProfile;
}

export const agentLabel = (n: number): string => `agent-${String(n).padStart(4, '0')}`;

// Pelny, deterministyczny zestaw tozsamosci 1..count: nieparzyste K, parzyste M (50/50), unikalne pary imie+nazwisko i maile.
export function generateIdentities(count: number): SyntheticIdentity[] {
  const depts = departmentSequence(count);
  const perDept = new Map<string, number>();
  const styles = generateStyles(count, depts.map((d) => d.code));
  const usedMail = new Set<string>();
  const out: SyntheticIdentity[] = [];
  for (let i = 0; i < count; i++) {
    const gender: Gender = i % 2 === 0 ? 'K' : 'M';
    const j = Math.floor(i / 2); // indeks w obrebie plci
    const firsts = gender === 'K' ? FIRST_K : FIRST_M;
    const firstName = firsts[j % firsts.length]!;
    // Przesuniecie nazwiska rosnace co pelny cykl imion: pary (imie, nazwisko) nie powtarzaja sie (sprawdza test).
    const base = LAST_ALL[(j + Math.floor(j / firsts.length)) % LAST_ALL.length]!;
    const lastName = gender === 'K' ? femaleSurname(base) : base;
    let local = `${asciiFold(firstName)}.${asciiFold(lastName)}`;
    if (usedMail.has(local)) local = `${local}.${String(i + 1).padStart(4, '0')}`;
    usedMail.add(local);
    const dept = depts[i]!;
    const k = perDept.get(dept.code) ?? 0;
    perDept.set(dept.code, k + 1);
    out.push({
      label: agentLabel(i + 1),
      gender,
      firstName,
      lastName,
      email: `${local}@${EMAIL_DOMAIN}`,
      department: dept,
      jobTitle: dept.titles[k % dept.titles.length]!,
      style: styles[i]!,
    });
  }
  return out;
}
