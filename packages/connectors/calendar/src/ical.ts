import type { AttendeeStatus, CalendarEvent } from './types.js';

const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const unesc = (s: string): string => s.replace(/\\n/gi, '\n').replace(/\\([;,\\])/g, '$1');

function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = ` ${rest.slice(74)}`;
  }
  out.push(rest);
  return out.join('\r\n');
}

export function toIcalDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error('niepoprawna data');
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export function fromIcalDate(v: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(v.trim());
  if (!m) return v;
  if (m[4] === undefined) return `${m[1]}-${m[2]}-${m[3]}`;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] ?? ''}`;
}

export interface IcalDraft {
  uid: string;
  title: string;
  start: string;
  end: string;
  attendees?: string[];
  description?: string;
  location?: string;
  organizer?: string;
}

export function buildIcal(d: IcalDraft): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ACOS//calendar//PL',
    'BEGIN:VEVENT',
    `UID:${d.uid}`,
    `DTSTAMP:${toIcalDate(d.start)}`,
    `DTSTART:${toIcalDate(d.start)}`,
    `DTEND:${toIcalDate(d.end)}`,
    `SUMMARY:${esc(d.title)}`,
  ];
  if (d.description) lines.push(`DESCRIPTION:${esc(d.description)}`);
  if (d.location) lines.push(`LOCATION:${esc(d.location)}`);
  if (d.organizer) lines.push(`ORGANIZER:mailto:${d.organizer}`);
  for (const a of d.attendees ?? []) lines.push(`ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${a}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

function unfold(text: string): string[] {
  return text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}

const PARTSTAT: Record<string, AttendeeStatus> = {
  ACCEPTED: 'accepted',
  DECLINED: 'declined',
  TENTATIVE: 'tentative',
  'NEEDS-ACTION': 'needsAction',
};

export function parseIcalEvents(text: string): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  let cur: Record<string, string> | null = null;
  let attendees: CalendarEvent['attendees'] = [];
  for (const line of unfold(text)) {
    if (line === 'BEGIN:VEVENT') {
      cur = {};
      attendees = [];
    } else if (line === 'END:VEVENT' && cur) {
      if (cur.UID && cur.DTSTART) {
        out.push({
          id: cur.UID,
          title: unesc(cur.SUMMARY ?? ''),
          start: fromIcalDate(cur.DTSTART),
          end: fromIcalDate(cur.DTEND ?? cur.DTSTART),
          attendees,
          ...(cur.ORGANIZER ? { organizer: cur.ORGANIZER.replace(/^mailto:/i, '') } : {}),
          ...(cur.DESCRIPTION ? { description: unesc(cur.DESCRIPTION) } : {}),
          untrusted: true,
        });
      }
      cur = null;
    } else if (cur) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const [name = '', ...params] = line.slice(0, i).split(';');
      const value = line.slice(i + 1);
      const key = name.toUpperCase();
      if (key === 'ATTENDEE') {
        const ps = params.find((p) => p.toUpperCase().startsWith('PARTSTAT='))?.slice(9).toUpperCase() ?? 'NEEDS-ACTION';
        attendees.push({ email: value.replace(/^mailto:/i, ''), status: PARTSTAT[ps] ?? 'needsAction' });
      } else if (!(key in cur)) {
        cur[key] = value;
      }
    }
  }
  return out;
}

const ICAL_STAT: Record<string, string> = { accept: 'ACCEPTED', tentative: 'TENTATIVE', decline: 'DECLINED' };

/** Ustawia PARTSTAT uczestnika `email`; zwraca null, gdy uczestnika nie ma w zdarzeniu. */
export function setPartstat(text: string, email: string, answer: 'accept' | 'tentative' | 'decline'): string | null {
  let found = false;
  const lines = unfold(text).map((line) => {
    if (!/^ATTENDEE[;:]/i.test(line) || !line.toLowerCase().endsWith(`mailto:${email.toLowerCase()}`)) return line;
    found = true;
    const i = line.indexOf(':');
    const params = line
      .slice(0, i)
      .split(';')
      .filter((p) => !p.toUpperCase().startsWith('PARTSTAT='));
    return fold(`${[...params, `PARTSTAT=${ICAL_STAT[answer]}`].join(';')}${line.slice(i)}`);
  });
  return found ? lines.join('\r\n') : null;
}
