import { hashId } from '../avatar/avatar-model';
import { POOL_FEMALE, POOL_MALE, POOL_SIZE } from './avatar-pool.gen';

// Stała tożsamość wizualna agenta AI: zdjęcie z puli 1000 syntetycznych portretów + przyjazne imię.
// Przypisanie zależy tylko od id (hash), więc jest stabilne między sesjami i ekranami.

export type Gender = 'K' | 'M';

const FEMALE_NAMES = ['Anna', 'Maria', 'Katarzyna', 'Małgorzata', 'Agnieszka', 'Barbara', 'Ewa', 'Krystyna', 'Magdalena', 'Joanna', 'Monika', 'Zofia', 'Aleksandra', 'Natalia', 'Julia', 'Karolina', 'Marta', 'Paulina', 'Weronika', 'Dominika', 'Patrycja', 'Justyna', 'Alicja', 'Iga', 'Klaudia', 'Oliwia', 'Hanna', 'Elżbieta', 'Iwona', 'Sylwia'];
const MALE_NAMES = ['Piotr', 'Krzysztof', 'Andrzej', 'Tomasz', 'Paweł', 'Jan', 'Michał', 'Marcin', 'Jakub', 'Adam', 'Łukasz', 'Mateusz', 'Marek', 'Grzegorz', 'Wojciech', 'Rafał', 'Dawid', 'Szymon', 'Filip', 'Bartosz', 'Kamil', 'Maciej', 'Robert', 'Artur', 'Sebastian', 'Damian', 'Tadeusz', 'Ireneusz', 'Kacper', 'Hubert'];

/** Płeć z imienia (polska końcówka -a, z wyjątkami); null gdy nie da się ustalić. */
export function genderFromName(name: string | undefined | null): Gender | null {
  const first = (name ?? '').replace(/^(Agent|Agentka|AI)\s+/i, '').trim().split(/\s+/)[0] ?? '';
  if (first.length < 3 || !/^\p{L}+$/u.test(first)) return null;
  if (MALE_NAMES.includes(first)) return 'M';
  if (FEMALE_NAMES.includes(first)) return 'K';
  const l = first.toLocaleLowerCase('pl-PL');
  if (['kuba', 'barnaba', 'bonawentura', 'kosma'].includes(l)) return 'M';
  return l.endsWith('a') ? 'K' : 'M';
}

export interface Identity { n: number; gender: Gender; displayName: string }

/** Numer portretu (1..POOL_SIZE) wg id i płci. */
export function portraitFor(id: string, gender?: Gender | null): { n: number; gender: Gender } {
  const h = hashId(id);
  const g: Gender = gender ?? (((h >>> 7) & 1) === 0 ? 'K' : 'M');
  const pool = g === 'K' ? POOL_FEMALE : POOL_MALE;
  return { n: pool[(h >>> 3) % pool.length] ?? 1, gender: g };
}

export function portraitId(n: number): string {
  return `p${String(n).padStart(4, '0')}`;
}

export function portraitSrc(n: number, size: 96 | 192 = 96): string {
  return `/ui/avatars/${portraitId(n)}-${size}.webp`;
}

/** Imię wyświetlane: jawne imię persony, a gdy go brak (kod/UUID/"Agent xxxx") stabilne imię dobrane z id. */
export function displayNameFor(id: string, given?: string | null, gender?: Gender): string {
  const g = (given ?? '').trim();
  if (g && !/^Agent\s+[0-9a-f]{6,}/i.test(g) && !/^[0-9a-f-]{16,}$/i.test(g) && !/^intent\./.test(g)) return g;
  const h = hashId(`name:${id}`);
  const names = (gender ?? portraitFor(id).gender) === 'K' ? FEMALE_NAMES : MALE_NAMES;
  return names[h % names.length] ?? 'Agent';
}

export function identityOf(id: string, opts?: { name?: string | null; gender?: Gender | null }): Identity {
  const gender = opts?.gender ?? genderFromName(opts?.name) ?? undefined;
  const p = portraitFor(id, gender);
  return { n: p.n, gender: p.gender, displayName: displayNameFor(id, opts?.name, p.gender) };
}

export { POOL_SIZE };
