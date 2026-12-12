import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { OfficeMap } from '../src/ui/OfficeMap';

describe('OfficeMap B', () => {
  it('pusty dział: jeden slot "Zatrudnij pierwszego agenta" z parametrem działu, kafel AI CEO, przycisk animacji', () => {
    const h = renderToStaticMarkup(<OfficeMap agents={[]} drafts={[]} />);
    expect(h).toContain('/ai-hr?dzial=CMO');
    expect(h).toContain('Zatrudnij pierwszego agenta');
    expect(h).toContain('data-testid="om-ceo"');
    expect(h).toContain('Wstrzymaj animacje');
    expect(h).not.toContain('Wolne miejsce');
  });
  it('biurko to przycisk otwierający panel agenta', () => {
    const h = renderToStaticMarkup(<OfficeMap agents={[{ id: 'a1', zone: 'CRO', status: 'active', pending: 2, decided: 3 } as never]} drafts={[]} />);
    expect(h).toContain('Otwórz panel agenta');
    expect(h).toContain('Zajęte miejsca: 1 z 4');
    expect(h).toContain('2 spraw czeka');
  });
});
