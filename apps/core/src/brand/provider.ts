import type { BrandRepo } from './repos.js';
import { DEFAULT_TEMPLATES } from './defaults.js';
import { renderTemplate } from './validate.js';

// Dane Brand Kitu potrzebne do renderu tresci wychodzacej (bez PII osoby).
export interface BrandRenderContext {
  companyName: string;
  companyLine: string;
  letterheadHtml: string;
  signatureHtml: string;
}

export interface BrandContextProvider {
  /** null = brak Brand Kitu w instancji (tresc wychodzi bez papeterii, ze stopka AI tekstowa). */
  context(): Promise<BrandRenderContext | null>;
}

// Czyta najnowszy kit i aktywne (zatwierdzone) szablony; brak zatwierdzonego = szablon domyslny.
export class RepoBrandContextProvider implements BrandContextProvider {
  constructor(private readonly repo: BrandRepo) {}
  async context(): Promise<BrandRenderContext | null> {
    const kit = await this.repo.latestKit();
    if (!kit) return null;
    const [lh, sig] = await Promise.all([this.repo.activeTemplate('letterhead'), this.repo.activeTemplate('signature')]);
    return {
      companyName: kit.companyName,
      companyLine: kit.companyLine,
      letterheadHtml: lh?.html ?? DEFAULT_TEMPLATES.letterhead,
      signatureHtml: sig?.html ?? DEFAULT_TEMPLATES.signature,
    };
  }
}

const BODY_TOKEN = '\u0000BODY\u0000';
const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Sklada HTML wiadomosci: papeteria + tresc (escapowana, \n -> <br>) + sygnatura + stopka AI.
// Tresc wchodzi przez token, wiec nigdy nie jest interpretowana jako znacznik szablonu ani HTML.
export function renderBrandedBody(
  ctx: BrandRenderContext,
  p: { body: string; senderName?: string; senderRole?: string },
): string {
  const signature = renderTemplate(ctx.signatureHtml, { display_name: p.senderName ?? '', role_title: p.senderRole ?? '' }, { appendFooter: false });
  const bodyHtml = `${escapeHtml(p.body).replace(/{{/g, '&#123;&#123;').replace(/\r?\n/g, '<br>')}${signature}`;
  const page = renderTemplate(ctx.letterheadHtml, {
    company_name: ctx.companyName, company_line: ctx.companyLine, body: BODY_TOKEN,
  });
  return page.split(BODY_TOKEN).join(bodyHtml);
}
