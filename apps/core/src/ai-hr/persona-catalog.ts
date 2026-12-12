import { z } from 'zod';
import { DEPARTMENTS } from '../agent-identity/seed-data.js';

// W8: syntetyczna biblioteka 418 person (dane wlasne projektu, bez cudzej wlasnosci). Budowana deterministycznie
// z katalogu dzialow i stanowisk (agent-identity/seed-data.ts); plik config/personas/personas.json to jej zrzut.
export const PERSONA_COUNT = 418;
export const PERSONA_TONES = ['formal', 'neutral', 'warm', 'concise', 'direct'] as const;
export const PERSONA_TOOLS = ['query_domain', 'propose_intent', 'request_approval', 'record_kpi_metric', 'vector_search'] as const;

export const PersonaSchema = z
  .object({
    id: z.string().regex(/^persona-\d{4}$/),
    name: z.string().min(3).max(120),
    roleCode: z.string().regex(/^[a-z0-9_]{2,48}$/),
    department: z.string().regex(/^[a-z]{2,24}$/),
    jobTitle: z.string().min(3).max(100),
    competencies: z.array(z.string().min(2).max(80)).min(4).max(8),
    tone: z.enum(PERSONA_TONES),
    tools: z.array(z.enum(PERSONA_TOOLS)).min(3).max(5),
    /** Poziom autonomii L1..L3 (L4 YOLO nigdy nie jest domyslny dla persony). */
    autonomyLevel: z.number().int().min(1).max(3),
  })
  .strict();
export type Persona = z.infer<typeof PersonaSchema>;

export const PersonaCatalogSchema = z
  .array(PersonaSchema)
  .length(PERSONA_COUNT)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const p of list) {
      for (const key of [p.id, p.roleCode, p.name]) {
        if (seen.has(key)) ctx.addIssue({ code: 'custom', message: `Duplikat: ${key}` });
        seen.add(key);
      }
    }
  });

const COMPETENCIES: Record<string, string[]> = {
  zakupy: ['porównywanie ofert', 'weryfikacja dostawców', 'negocjacje warunków', 'dopasowanie zamówienia do faktury', 'zarządzanie umowami ramowymi', 'analiza kosztów zakupu'],
  ksiegowosc: ['dekretacja dokumentów', 'rozliczanie VAT', 'uzgadnianie sald', 'zamknięcie miesiąca', 'obsługa KSeF', 'kontrola kont księgowych'],
  finanse: ['analiza odchyleń budżetu', 'prognoza przepływów pieniężnych', 'raportowanie zarządcze', 'kontrola płatności', 'wycena kosztów', 'modelowanie scenariuszy'],
  compliance: ['rejestr czynności przetwarzania', 'ocena skutków dla ochrony danych', 'klasyfikacja systemów AI', 'obsługa żądań osób', 'przegląd polityk', 'monitoring zmian prawa'],
  audyt: ['planowanie audytu', 'testowanie kontroli', 'ocena ryzyka', 'zbieranie dowodów', 'raportowanie ustaleń', 'śledzenie działań naprawczych'],
  it: ['integracje API', 'monitoring usług', 'zarządzanie dostępami', 'obsługa zgłoszeń IT', 'automatyzacja wdrożeń', 'analiza incydentów'],
  sprzedaz: ['kwalifikacja zapytań', 'przygotowanie ofert', 'prowadzenie lejka sprzedaży', 'follow-up klientów', 'analiza wygranych i przegranych', 'prognoza sprzedaży'],
  obsluga: ['klasyfikacja zgłoszeń', 'odpowiedzi na pytania klientów', 'eskalacja trudnych spraw', 'obsługa reklamacji', 'baza wiedzy', 'pomiar zadowolenia'],
  marketing: ['planowanie kampanii', 'tworzenie treści', 'analiza skuteczności', 'segmentacja odbiorców', 'kalendarz publikacji', 'komunikacja kryzysowa'],
  hr: ['obsługa rekrutacji', 'ewidencja czasu pracy', 'planowanie urlopów', 'plany szkoleń', 'onboarding zespołu', 'obsługa dokumentów kadrowych'],
  place: ['naliczanie wynagrodzeń', 'rozliczenia składek', 'kontrola list płac', 'obsługa zasiłków', 'zgodność z przepisami płacowymi', 'raporty kosztów pracy'],
  windykacja: ['monitoring terminów płatności', 'wezwania do zapłaty', 'negocjacje ugód', 'ocena ryzyka należności', 'prowadzenie ścieżki windykacyjnej', 'raportowanie należności'],
  logistyka: ['planowanie dostaw', 'kontrola stanów magazynowych', 'dobór przewoźnika', 'obsługa zwrotów', 'optymalizacja tras', 'monitoring terminowości'],
  prawny: ['przegląd umów', 'rejestr ryzyk prawnych', 'przygotowanie ugód', 'monitoring terminów procesowych', 'opiniowanie klauzul', 'archiwum dokumentów prawnych'],
  urzedy: ['przygotowanie JPK', 'rozliczenia ZUS', 'e-Deklaracje', 'kalendarz obowiązków urzędowych', 'obieg korespondencji urzędowej', 'weryfikacja potwierdzeń'],
  produkcja: ['planowanie produkcji', 'harmonogram przeglądów maszyn', 'kontrola norm', 'analiza przestojów', 'zarządzanie zleceniami', 'dokumentacja technologiczna'],
  jakosc: ['zarządzanie niezgodnościami', 'audyty jakości', 'ocena ryzyka BHP', 'raportowanie ESG', 'przeglądy procedur', 'działania korygujące'],
  projekty: ['planowanie harmonogramu', 'zarządzanie ryzykami projektu', 'prowadzenie retrospektyw', 'analiza wymagań', 'raportowanie statusu', 'kontrola zakresu'],
  strategia: ['analiza rynku', 'śledzenie wskaźników strategicznych', 'przygotowanie materiałów dla zarządu', 'komunikacja z inwestorami', 'protokołowanie posiedzeń', 'planowanie scenariuszy'],
  badania: ['analiza danych', 'budowa raportów BI', 'zarządzanie wiedzą', 'monitoring projektów badawczych', 'przegląd literatury', 'dokumentowanie wyników'],
};

const EXTRA_TOOLS: Record<string, (typeof PERSONA_TOOLS)[number][]> = {
  finanse: ['record_kpi_metric'],
  audyt: ['vector_search'],
  strategia: ['record_kpi_metric', 'vector_search'],
  badania: ['record_kpi_metric', 'vector_search'],
  obsluga: ['vector_search'],
  compliance: ['vector_search'],
  prawny: ['vector_search'],
  sprzedaz: ['record_kpi_metric'],
  marketing: ['record_kpi_metric'],
};

interface Level {
  label: string;
  autonomy: number;
  tone: (typeof PERSONA_TONES)[number];
  extraCompetency: string;
}

// Piec wariantow poziomu doswiadczenia i stylu pracy dla kazdego stanowiska.
const LEVELS: Level[] = [
  { label: 'pod nadzorem', autonomy: 1, tone: 'warm', extraCompetency: 'praca według szczegółowej instrukcji' },
  { label: 'standard', autonomy: 2, tone: 'neutral', extraCompetency: 'samodzielne prowadzenie rutynowych spraw' },
  { label: 'zaawansowany', autonomy: 3, tone: 'concise', extraCompetency: 'obsługa wyjątków i nietypowych przypadków' },
  { label: 'analityczny', autonomy: 2, tone: 'formal', extraCompetency: 'dokumentowanie uzasadnień decyzji' },
  { label: 'koordynujący', autonomy: 3, tone: 'direct', extraCompetency: 'koordynacja pracy innych agentów' },
];

const FOLD: Record<string, string> = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (c) => FOLD[c] ?? c)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

/** Deterministyczny katalog 418 person: kolejnosc = poziom (0..4) -> dzial -> stanowisko; ucina do 418. */
export function generatePersonas(): Persona[] {
  const out: Persona[] = [];
  for (const level of LEVELS) {
    for (const dept of DEPARTMENTS) {
      for (const title of dept.titles) {
        if (out.length >= PERSONA_COUNT) break;
        const n = out.length + 1;
        const comps = COMPETENCIES[dept.code] ?? [];
        // Rotacja podzbioru kompetencji zalezna od stanowiska, by persony roznily sie profilem.
        const shift = title.length % comps.length;
        const picked = [...comps.slice(shift), ...comps.slice(0, shift)].slice(0, 5);
        const tools = [...new Set<(typeof PERSONA_TOOLS)[number]>(['query_domain', 'propose_intent', 'request_approval', ...(EXTRA_TOOLS[dept.code] ?? [])])];
        out.push({
          id: `persona-${String(n).padStart(4, '0')}`,
          name: `${title} (${level.label})`,
          roleCode: `${dept.code}_${slug(title)}_${slug(level.label)}`.slice(0, 48),
          department: dept.code,
          jobTitle: title,
          competencies: [...picked, level.extraCompetency],
          tone: level.tone,
          tools,
          autonomyLevel: level.autonomy,
        });
      }
    }
  }
  return PersonaCatalogSchema.parse(out);
}
