// Generator syntetycznego korpusu PII PL (deterministyczny, dane wymyslone). Uruchom: node packages/testing/pii/gen-corpus.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let seed = 20261130;
const rnd = (n) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed % n;
};
const pick = (a) => a[rnd(a.length)];
const dg = (n) => Array.from({ length: n }, () => rnd(10));
const w = (d, ws) => ws.reduce((a, x, i) => a + x * d[i], 0);

const pesel = () => {
  const d = [...dg(10)];
  d[2] = rnd(2); d[3] = 1 + rnd(9); d[4] = rnd(3); d[5] = 1 + rnd(8);
  return [...d, (10 - (w(d, [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]) % 10)) % 10].join('');
};
const nip = () => {
  for (;;) {
    const d = [1 + rnd(9), ...dg(8)];
    const c = w(d, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11;
    if (c !== 10) return [...d, c].join('');
  }
};
const regon9 = () => {
  const d = dg(8);
  const c = w(d, [8, 9, 2, 3, 4, 5, 6, 7]) % 11;
  return [...d, c === 10 ? 0 : c].join('');
};
const regon14 = () => {
  const b = regon9().split('').map(Number);
  const d = [...b, ...dg(4)];
  const c = w(d, [2, 4, 8, 5, 0, 9, 7, 3, 6, 1, 2, 4, 8]) % 11;
  return [...d, c === 10 ? 0 : c].join('');
};
const iban = () => {
  const bban = dg(24).join('');
  let rem = 0;
  for (const ch of bban + '2521' + '00') rem = (rem * 10 + Number(ch)) % 97;
  const cc = String(98 - rem).padStart(2, '0');
  return 'PL' + cc + bban;
};
const ibanSp = (s) => s.slice(0, 4) + ' ' + s.slice(4).replace(/(\d{4})(?=\d)/g, '$1 ');
const L = 'ABCDEFGHIJKLMNPRSTUVWXYZ';
const dowod = () => {
  const l = [0, 1, 2].map(() => rnd(L.length));
  const lv = l.map((i) => 10 + L.charCodeAt(i) - 65);
  const n = dg(5);
  const base = [...lv, 0, ...n];
  const ctl = w(base, [7, 3, 1, 0, 7, 3, 1, 7, 3]) % 10;
  return l.map((i) => L[i]).join('') + ctl + n.join('');
};
const badDigit = (s) => {
  const i = s.length - 1;
  const c = Number(s[i]);
  return s.slice(0, i) + ((c + 1 + rnd(8)) % 10);
};

const streets = ['Długa', 'Krótka', 'Lipowa', 'Polna', 'Słoneczna', 'Mickiewicza', 'Kościuszki', 'Piłsudskiego', 'Leśna', 'Ogrodowa'];
const streetsLoc = { Długa: 'Długiej', Krótka: 'Krótkiej', Lipowa: 'Lipowej', Polna: 'Polnej', Słoneczna: 'Słonecznej', Mickiewicza: 'Mickiewicza', Kościuszki: 'Kościuszki', Piłsudskiego: 'Piłsudskiego', Leśna: 'Leśnej', Ogrodowa: 'Ogrodowej' };
const cities = ['Warszawa', 'Kraków', 'Wrocław', 'Poznań', 'Gdańsk', 'Łódź', 'Lublin', 'Katowice'];
const address = () => {
  const s = pick(streets);
  const n = 1 + rnd(120) + (rnd(3) === 0 ? '/' + (1 + rnd(60)) : '');
  const zip = `${String(10 + rnd(80))}-${String(rnd(1000)).padStart(3, '0')}`;
  const city = pick(cities);
  const form = rnd(3);
  if (form === 0) return `ul. ${s} ${n}, ${zip} ${city}`;
  if (form === 1) return `ulica ${s} ${n}, ${zip} ${city}`;
  return `ul. ${streetsLoc[s]} ${n}, ${zip} ${city}`;
};

// Szablony: {k} = miejsce na dane; prefix zdania przed wartoscia nie jest PII.
const T = {
  pesel: ['Klient podał numer PESEL {v} w formularzu.', 'Proszę zweryfikować osobę o PESEL {v}.', 'W aktach widnieje PESEL: {v}, proszę o potwierdzenie.', 'Wnioskodawca (PESEL {v}) złożył reklamację.', 'Dane pracownika: PESEL {v}, umowa o pracę.'],
  nip: ['Faktura wystawiona na NIP {v}.', 'Kontrahent posiada NIP: {v}, proszę sprawdzić w VAT.', 'Firma o numerze NIP {v} zalega z płatnością.', 'Proszę o fakturę na NIP {v} do końca miesiąca.'],
  regon: ['Spółka ma numer REGON {v}.', 'W rejestrze znaleziono REGON: {v}.', 'Podaj REGON {v} w deklaracji.'],
  iban: ['Przelew na rachunek {v} w ciągu 7 dni.', 'Numer konta: {v}, tytuł: faktura.', 'Zwrot środków na {v} został zlecony.'],
  id_card: ['Dowód osobisty seria i numer {v} został okazany.', 'Dokument tożsamości: {v}, ważny do 2031.', 'Klient legitymował się dowodem {v}.'],
  address: ['Dostawa na adres: {v}.', 'Siedziba firmy mieści się przy {v}.', 'Proszę wysłać list na {v} listem poleconym.', 'Adres korespondencyjny klienta to {v}.'],
};
const NEG = {
  pesel: ['Zlecenie nr {v} zostało zamknięte.', 'Błędny PESEL {v} został odrzucony przez system.'],
  nip: ['Numer NIP {v} jest nieprawidłowy.', 'Kontrahent podał NIP {v} (literówka).'],
  regon: ['REGON {v} nie przechodzi walidacji.'],
  iban: ['Rachunek {v} jest nieprawidłowy.'],
  id_card: ['Dowód {v} odrzucono przy weryfikacji.'],
};
const NEUTRAL = ['Spotkanie zespołu odbędzie się we wtorek o 10:00.', 'Faktura nr 123/2026 na kwotę 15000 zł została zatwierdzona.', 'Proszę o aktualizację raportu kwartalnego do piątku.', 'Zamówienie 20260412 trafiło do magazynu.', 'Kod produktu 4005808 jest dostępny od ręki.', 'Wersja 12.4.1 systemu zostanie wdrożona w nocy.'];
const gens = { pesel, nip, regon: () => (rnd(3) === 0 ? regon14() : regon9()), iban: () => (rnd(2) ? iban() : ibanSp(iban())), id_card: dowod, address };

const rows = [];
const add = (tpl, value, kind) => {
  const i = tpl.indexOf('{v}');
  const text = tpl.replace('{v}', value);
  rows.push({ text, spans: kind ? [{ kind, start: i, end: i + value.length }] : [] });
};
const kinds = Object.keys(T);
// 195 pozytywow (kazdy rodzaj po ~32), 50 negatywow z bledna suma, 30 neutralnych, 25 mieszanych (2 trafienia)
for (let i = 0; i < 195; i++) {
  const k = kinds[i % kinds.length];
  add(pick(T[k]), gens[k](), k);
}
const negKinds = Object.keys(NEG);
for (let i = 0; i < 50; i++) {
  const k = negKinds[i % negKinds.length];
  let v = gens[k]();
  if (k === 'iban') v = badDigit(v.replace(/\s/g, ''));
  else if (k === 'id_card') v = v.slice(0, 3) + String((Number(v[3]) + 1 + rnd(8)) % 10) + v.slice(4);
  else v = badDigit(v);
  add(pick(NEG[k]), v, null);
}
for (let i = 0; i < 30; i++) rows.push({ text: pick(NEUTRAL), spans: [] });
for (let i = 0; i < 25; i++) {
  const a = pesel(), b = nip();
  const text = `Osoba z PESEL ${a} reprezentuje firmę o NIP ${b}.`;
  const sa = text.indexOf(a), sb = text.indexOf(b);
  rows.push({ text, spans: [{ kind: 'pesel', start: sa, end: sa + 11 }, { kind: 'nip', start: sb, end: sb + 10 }] });
}
const dir = dirname(fileURLToPath(import.meta.url));
writeFileSync(join(dir, 'pl-corpus.jsonl'), rows.map((r, i) => JSON.stringify({ id: `pl-${String(i + 1).padStart(3, '0')}`, ...r })).join('\n') + '\n');
console.log('zapisano', rows.length);
