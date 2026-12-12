import type { ReactNode } from 'react';
import { smartCell } from '../ui/ModuleFrame';
import { columnsOf, columnLabel, type Column } from './model';

export interface ModuleTableProps {
  caption: string;
  rows: readonly Record<string, unknown>[];
  /** Własne kolumny (klucz + etykieta); domyślnie wszystkie klucze wierszy. */
  columns?: readonly Column[];
  /** Własny render komórki (np. awatar); domyślnie tekst. */
  renderCell?: (row: Record<string, unknown>, key: string) => ReactNode;
}

export function ModuleTable({ caption, rows, columns, renderCell }: ModuleTableProps) {
  const cols: readonly Column[] = columns ?? columnsOf(rows).map((key) => ({ key, label: columnLabel(key) }));
  return (
    <div className="mod-table-wrap mf-table-wrap" role="region" aria-label={caption} tabIndex={0}>
      <table className="mod-table mf-table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.key} scope="col">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {cols.map((c) => (
                <td key={c.key} data-label={c.label}>
                  {renderCell ? renderCell(r, c.key) : smartCell(r, c.key)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
