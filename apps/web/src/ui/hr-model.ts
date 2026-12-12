// Normalizacja danych AI HR (czysta): obsługuje kształt rzeczywisty (RoleDraft.content) i uproszczony (demo).
export interface PersonaVm { id: string; name: string; jobTitle: string; department: string; tone: string; autonomy: string }
export interface DraftVm { id: string; title: string; department: string; status: 'draft' | 'pending' | 'hired'; personaName: string; accreditations: string[] }

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export function normalizePersonas(input: unknown): PersonaVm[] {
  const list = Array.isArray(rec(input)['personas']) ? (rec(input)['personas'] as unknown[]) : [];
  return list.map((p) => {
    const r = rec(p);
    const lvl = r['autonomyLevel'];
    return { id: str(r['id']), name: str(r['name']), jobTitle: str(r['jobTitle']), department: str(r['department']), tone: str(r['tone']), autonomy: typeof lvl === 'number' ? `L${lvl}` : str(lvl) };
  }).filter((p) => p.id && p.name);
}

export function statusOf(s: string): DraftVm['status'] {
  const t = s.toLocaleLowerCase('pl-PL');
  if (t === 'hired' || t.includes('zatrudnion')) return 'hired';
  if (t === 'pending_approval' || t.includes('oczekuj')) return 'pending';
  return 'draft';
}
export const DRAFT_STATUS_PL: Record<DraftVm['status'], string> = { draft: 'szkic', pending: 'czeka na Twoją zgodę', hired: 'zatrudniony' };

export function normalizeDrafts(input: unknown): DraftVm[] {
  const list = Array.isArray(rec(input)['drafts']) ? (rec(input)['drafts'] as unknown[]) : [];
  return list.map((d) => {
    const r = rec(d);
    const content = rec(r['content']);
    const card = rec(content['jobCard']);
    const persona = content['persona'] ? rec(content['persona']) : null;
    const tools = rec(content['manifest'])['tools'];
    const acc = Array.isArray(tools) ? tools.map(String) : str(r['accreditations']) ? str(r['accreditations']).split(',').map((x) => x.trim()).filter(Boolean) : [];
    return {
      id: str(r['id']),
      title: str(card['title']) || str(r['roleName']),
      department: str(card['department']) || str(r['department']),
      status: statusOf(str(r['status'])),
      personaName: persona ? str(persona['name']) : str(r['persona']),
      accreditations: acc,
    };
  }).filter((d) => d.id);
}
