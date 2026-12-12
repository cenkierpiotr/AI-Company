import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { cacheControlFor } from '../../core/src/web/handler';
import { PromptGateRow } from '../src/eval/EvalPanels';
import { EvidencePreview } from '../src/features/evidence/EvidencePreview';

describe('R1-QS-01 cache statyk', () => {
  it('statyki cache, HTML i dane no-store', () => {
    expect(cacheControlFor('/_next/static/chunks/a.js')).toContain('immutable');
    expect(cacheControlFor('/ui/avatars/p0001-96.webp')).toContain('max-age=86400');
    expect(cacheControlFor('/fonts/x.woff2')).toContain('max-age');
    expect(cacheControlFor('/biuro')).toBe('no-store');
  });
});

describe('R1-QS-03 eval odporny na niepelny rekord', () => {
  it('nie wywala sie bez new_hash', () => {
    const html = renderToStaticMarkup(<PromptGateRow change={{ id: 'x', prompt_id: 'p', proposed_by: 'a', status: 'proposed', regression_passed: null, approved_by: null } as never} />);
    expect(html).toContain('p');
  });
});

describe('R1-QS-07 EvidenceView bez inline style', () => {
  it('SSR nie zawiera atrybutu style, ramki sa w DOM', () => {
    const html = renderToStaticMarkup(<EvidencePreview />);
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).toContain('data-bbox-for="gross"');
  });
});
