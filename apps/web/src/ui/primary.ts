// Główne pozycje nawigacji (reszta modułów w rozwijanej sekcji). Ikony: proste ścieżki SVG, dekoracyjne.
export const PRIMARY: readonly { href: string; label: string; icon: string }[] = [
  { href: '/', label: 'Pulpit', icon: 'M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z' },
  { href: '/biuro', label: 'Biuro', icon: 'M4 21V5l8-3 8 3v16M9 21v-5h6v5M8 9h2M14 9h2M8 13h2M14 13h2' },
  { href: '/inbox', label: 'Skrzynka', icon: 'M3 13l3-8h12l3 8v6a1 1 0 01-1 1H4a1 1 0 01-1-1zM3 13h5l1 3h6l1-3h5' },
  { href: '/ai-hr', label: 'Zespół AI', icon: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-7 7-7s7 3 7 7M17 4a4 4 0 010 7M19 14c2 1 3 3 3 7' },
  { href: '/raport', label: 'Raport', icon: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3' },
  { href: '/ustawienia', label: 'Ustawienia', icon: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12a7 7 0 00-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 00-2-1.2L14 3h-4l-.5 2.6a7 7 0 00-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 000 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 002 1.2L10 21h4l.5-2.6a7 7 0 002-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z' },
];
