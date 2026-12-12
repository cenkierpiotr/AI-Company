/** UX-19: moduły, które zgłosiły stan "wyłączony", znikają z listy "Wszystkie moduły" (zapamiętane w przeglądarce). */
const KEY = 'acos-disabled-modules';

export function readDisabledModules(): string[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function markModuleDisabled(path: string, enabled = false): void {
  try {
    const cur = new Set(readDisabledModules());
    if (enabled) cur.delete(path);
    else cur.add(path);
    localStorage.setItem(KEY, JSON.stringify([...cur]));
  } catch {
    /* brak dostępu do pamięci */
  }
}

export function filterEnabled<T extends { href: string }>(items: readonly T[], disabled: readonly string[]): T[] {
  return items.filter((i) => !disabled.includes(i.href));
}
