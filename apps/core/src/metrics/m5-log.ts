// M5 R-03: weryfikacja dziennika dogfoodingu (docs/dogfood/m5-log.md). Format: tabela markdown, pierwsza kolumna to data YYYY-MM-DD.
// Bez Date.now()/new Date(): arytmetyka dat na numerach dni (Date.UTC jest czysta).
export const M5_LOG_REQUIRED_DAYS = 14;

export interface M5LogCheck {
  /** Unikalne poprawne daty (YYYY-MM-DD), rosnaco. */
  dates: string[];
  /** Wiersze z pierwsza kolumna wygladajaca na date, ale niepoprawna (np. 2026-02-31). */
  invalidRows: number;
  /** Wiersze z data w przyszlosci (wzgledem `today`) albo z pustym scenariuszem/wynikiem: nie liczą sie jako dowod. */
  rejectedRows: number;
  /** Najdluzsza seria kolejnych dni kalendarzowych. */
  longestStreak: number;
  proven: boolean;
  detail: string;
}

const ROW = /^\s*\|\s*(\d{4})-(\d{2})-(\d{2})\s*\|(.*)$/;

function dayNumber(y: number, m: number, d: number): number | null {
  const ms = Date.UTC(y, m - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
  return ms / 86_400_000;
}

/**
 * `today` (YYYY-MM-DD, data lokalna Europe/Warsaw wyznaczona przez wolajacego) odrzuca wpisy z przyszlosci: wstepnie wypelniony
 * kalendarz nie moze byc dowodem. Wiersz bez scenariusza lub wyniku (puste komorki) tez nie liczy sie jako wpis.
 */
export function verifyM5Log(markdown: string, requiredDays: number = M5_LOG_REQUIRED_DAYS, today?: string): M5LogCheck {
  const byNum = new Map<number, string>();
  let invalidRows = 0;
  let rejectedRows = 0;
  const tm = today === undefined ? null : /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  const todayNum = tm ? dayNumber(Number(tm[1]), Number(tm[2]), Number(tm[3])) : null;
  for (const line of markdown.split('\n')) {
    const m = ROW.exec(line);
    if (!m) continue;
    const n = dayNumber(Number(m[1]), Number(m[2]), Number(m[3]));
    const cells = (m[4] ?? '').split('|').map((c) => c.trim());
    if (n === null) invalidRows++;
    else if ((todayNum !== null && n > todayNum) || !cells[0] || !cells[1]) rejectedRows++;
    else byNum.set(n, `${m[1]}-${m[2]}-${m[3]}`);
  }
  const nums = [...byNum.keys()].sort((a, b) => a - b);
  let longest = 0;
  let run = 0;
  let prev = Number.NaN;
  for (const n of nums) {
    run = n === prev + 1 ? run + 1 : 1;
    prev = n;
    if (run > longest) longest = run;
  }
  const proven = longest >= requiredDays;
  const detail = proven
    ? `dziennik: ${longest} kolejnych dni wpisow (wymagane ${requiredDays})`
    : `brak dowodu: dziennik ma ${longest} kolejnych dni wpisow (wymagane ${requiredDays}), unikalnych dat ${nums.length}`;
  return { dates: nums.map((n) => byNum.get(n) as string), invalidRows, rejectedRows, longestStreak: longest, proven, detail };
}
