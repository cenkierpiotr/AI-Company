import { lineDiff } from './diff';

const MARK = { same: '  ', add: '+ ', del: '- ' } as const;
const SR = { same: 'bez zmian', add: 'dodano', del: 'usunięto' } as const;

export function DiffView({ before, after }: { before: string; after: string }) {
  const lines = lineDiff(before, after);
  return (
    <div className="edit-diff" data-testid="edit-diff" role="group" aria-label="Zmiany przed i po">
      {lines.map((l, i) => (
        <div key={`${i}-${l.kind}`} className={`diff-line diff-${l.kind}`} data-kind={l.kind}>
          <span aria-hidden="true">{MARK[l.kind]}</span>
          <span className="sr-only">{SR[l.kind]}: </span>
          {l.text}
        </div>
      ))}
    </div>
  );
}
