import { AI_FOOTER_TEXT } from '../templates/ai-label.js';
import { MAX_LOGO_BYTES, type BrandKitInput, type TemplateKind } from './types.js';

export interface Validation {
  ok: boolean;
  errors: { field: string; message: string }[];
}

export const AI_FOOTER_PLACEHOLDER = '{{ai_footer}}';

export function validateBrandKit(k: BrandKitInput): Validation {
  const errors: Validation['errors'] = [];
  const req = (field: keyof BrandKitInput, v: string, max: number): void => {
    if (v.trim() === '') errors.push({ field, message: 'Pole obowiazkowe' });
    else if (v.length > max) errors.push({ field, message: `Maksymalnie ${max} znakow` });
  };
  req('companyName', k.companyName, 200);
  req('companyLine', k.companyLine, 500);
  req('contactEmail', k.contactEmail, 200);
  if (k.contactEmail.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(k.contactEmail)) {
    errors.push({ field: 'contactEmail', message: 'Niepoprawny adres e-mail' });
  }
  if (!/^#[0-9a-fA-F]{6}$/.test(k.primaryColor)) errors.push({ field: 'primaryColor', message: 'Kolor w formacie #rrggbb' });
  if (k.logoUrl !== undefined) {
    if (!/^https:\/\/[^\s]+$/.test(k.logoUrl)) errors.push({ field: 'logoUrl', message: 'Logo tylko przez https' });
    if (k.logoBytes === undefined) errors.push({ field: 'logoBytes', message: 'Podaj rozmiar logo' });
  }
  if (k.logoBytes !== undefined && (k.logoBytes < 1 || k.logoBytes > MAX_LOGO_BYTES)) {
    errors.push({ field: 'logoBytes', message: `Logo maksymalnie ${MAX_LOGO_BYTES} bajtow` });
  }
  return { ok: errors.length === 0, errors };
}

// Guard szablonu: stopka AI nieusuwalna, brak zewnetrznych obrazow bez https, brak skryptow,
// brak ukrywania tresci (display:none, visibility:hidden, font-size:0, opacity:0).
export function validateTemplateHtml(kind: TemplateKind, html: string): Validation {
  const errors: Validation['errors'] = [];
  const push = (message: string): void => { errors.push({ field: 'html', message }); };
  if (html.trim() === '') push('Pusty szablon');
  if (html.length > 100_000) push('Szablon za duzy');
  if (kind !== 'signature' && !html.includes(AI_FOOTER_PLACEHOLDER)) {
    push(`Szablon musi zawierac znacznik ${AI_FOOTER_PLACEHOLDER} (stopka AI jest nieusuwalna)`);
  }
  if (/<\s*(script|iframe|object|embed|link|form|svg|math|base|meta|frame|frameset|applet|template|noscript)\b/i.test(html)) {
    push('Niedozwolony element (script, iframe, object, embed, link, form, svg, math, base, meta)');
  }
  if (/\bon[a-z]+\s*=/i.test(html)) push('Niedozwolony atrybut zdarzenia');
  if (/javascript:|vbscript:|data:/i.test(html)) push('Niedozwolony protokol (javascript:, vbscript:, data:)');
  // Encje HTML w szablonie pozwalaja zaslonic protokol (np. &#106;avascript:); szablony ich nie potrzebuja.
  if (/&#x?[0-9a-f]+;?|&(colon|tab|newline);/i.test(html)) push('Niedozwolone encje numeryczne w szablonie');
  for (const m of html.matchAll(/<\s*a\b[^>]*\bhref\s*=\s*["']?([^"'\s>]+)/gi)) {
    if (!/^(https:\/\/|mailto:|tel:)/i.test(m[1] ?? '')) push('Odnosniki wylacznie https, mailto lub tel');
  }
  if (/\bsrcset\s*=|\bformaction\s*=|\bxlink:href\s*=/i.test(html)) push('Niedozwolony atrybut (srcset, formaction, xlink:href)');
  if (/display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d])|opacity\s*:\s*0(?![.\d])|<\s*style\b/i.test(html)) {
    push('Niedozwolone ukrywanie tresci lub blok style (stopka AI musi byc widoczna)');
  }
  for (const m of html.matchAll(/<\s*img\b[^>]*\bsrc\s*=\s*["']?([^"'\s>]+)/gi)) {
    const src = m[1] ?? '';
    if (!/^https:\/\//i.test(src)) push('Obrazy wylacznie przez https');
  }
  if (/url\(\s*["']?(?!https:\/\/)/i.test(html)) push('url() w CSS wylacznie przez https');
  return { ok: errors.length === 0, errors };
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const FOOTER_HTML = `<div style="font-size:11px;color:#666;margin-top:16px;">${escapeHtml(AI_FOOTER_TEXT.trim())}</div>`;

// Renderuje szablon. Wartosci sa escapowane, znacznik stopki nie moze pochodzic z danych,
// a stopka AI jest dolaczana ZAWSZE (takze gdy szablon jej nie zawiera).
export function renderTemplate(html: string, vars: Record<string, string>, opts: { appendFooter?: boolean } = {}): string {
  const withVars = html.replace(/\{\{([a-z_]+)\}\}/g, (whole, key: string) => {
    if (key === 'ai_footer') return whole;
    const v = vars[key];
    return v === undefined ? '' : escapeHtml(v).replace(/\{\{/g, '&#123;&#123;');
  });
  const count = withVars.split(AI_FOOTER_PLACEHOLDER).length - 1;
  if (count === 0) return opts.appendFooter === false ? withVars : withVars + FOOTER_HTML;
  const first = withVars.indexOf(AI_FOOTER_PLACEHOLDER);
  const cleaned = withVars.split(AI_FOOTER_PLACEHOLDER).join('');
  return cleaned.slice(0, first) + FOOTER_HTML + cleaned.slice(first);
}

const C2PA_FORMATS = new Set(['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'application/pdf', 'audio/mpeg', 'audio/wav']);

// Oznaczenie tresci syntetycznej: znacznik AI zawsze, manifest C2PA tam, gdzie format pozwala.
export function syntheticMarker(mime: string): { aiGenerated: true; c2pa: boolean } {
  return { aiGenerated: true, c2pa: C2PA_FORMATS.has(mime.toLowerCase()) };
}
