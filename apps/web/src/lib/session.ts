import type { Role, SessionInfo } from '@acos/contracts';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

const RANK: Record<Role, number> = { viewer: 0, approver: 1, compliance: 2, admin: 3 };

// Adres core widziany z procesu Next (ten sam proces, więc pętla zwrotna).
export const CORE_INTERNAL_URL = process.env['CORE_INTERNAL_URL'] ?? `http://127.0.0.1:${process.env['PORT'] ?? '3000'}`;

// Wywołać na początku każdej chronionej strony (Server Component): zwraca sesję albo przekierowuje.
// Brak sesji -> /login; za niska rola -> / (strażnik w core i tak przepuszcza tylko zalogowanych).
export async function requireSession(minRole: Role = 'viewer'): Promise<SessionInfo> {
  const jar = await cookies();
  const header = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  let res: Response;
  try {
    res = await fetch(`${CORE_INTERNAL_URL}/api/v1/auth/me`, { headers: { cookie: header }, cache: 'no-store' });
  } catch {
    redirect('/login');
  }
  if (!res.ok) redirect('/login');
  const info = (await res.json()) as SessionInfo;
  if (RANK[info.role] < RANK[minRole]) redirect('/');
  return info;
}
