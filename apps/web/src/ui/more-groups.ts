export interface MoreLink { href: string; label: string }
export interface MoreGroup { name: string; items: MoreLink[] }

const BY_HREF: Record<string, string> = {
  '/isms': 'Zgodność i ryzyko', '/qms': 'Jakość i operacje', '/itsm': 'IT', '/bhp-esg': 'Zgodność i ryzyko', '/policies': 'Zgodność i ryzyko',
  '/insurance': 'Zgodność i ryzyko', '/risk': 'Zgodność i ryzyko', '/internal-audit': 'Zgodność i ryzyko', '/controls': 'Zgodność i ryzyko',
  '/board': 'Zarząd i strategia', '/strategy': 'Zarząd i strategia', '/investor-relations': 'Zarząd i strategia', '/pr-comms': 'Komunikacja',
  '/legal': 'Zgodność i ryzyko', '/authorities': 'Zgodność i ryzyko', '/group': 'Zarząd i strategia', '/bi': 'Zarząd i strategia',
  '/zespoly': 'Zespół i dokumenty', '/ksiazka-adresowa': 'Zespół i dokumenty', '/dokumenty': 'Zespół i dokumenty', '/canvas': 'Zespół i dokumenty',
  '/tasks': 'Zespół i dokumenty', '/admin/compliance': 'Zgodność i ryzyko', '/compliance/whistle': 'Zgodność i ryzyko',
  '/admin/eval': 'Administracja', '/admin/metryki': 'Administracja', '/admin/ekonomia': 'Administracja',
};

/** Grupuje moduly wedlug dzialow: prefiks "Dzial: Nazwa" z etykiety, w razie braku mapa sciezek, a na koncu "Inne". Filtr po tekscie. */
export function groupModules(links: readonly MoreLink[], query = ''): MoreGroup[] {
  const q = query.trim().toLocaleLowerCase('pl-PL');
  const map = new Map<string, MoreLink[]>();
  for (const l of links) {
    const i = l.label.indexOf(': ');
    const group = i > 0 ? l.label.slice(0, i) : BY_HREF[l.href] ?? BY_HREF[`/${l.href.split('/')[1] ?? ''}`] ?? 'Inne';
    const label = i > 0 ? l.label.slice(i + 2) : l.label;
    if (q && !`${group} ${label}`.toLocaleLowerCase('pl-PL').includes(q)) continue;
    const arr = map.get(group) ?? [];
    arr.push({ href: l.href, label });
    map.set(group, arr);
  }
  return [...map.entries()].sort(([a], [b]) => (a === 'Inne' ? 1 : b === 'Inne' ? -1 : a.localeCompare(b, 'pl'))).map(([name, items]) => ({ name, items }));
}
