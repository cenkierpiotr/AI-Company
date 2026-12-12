import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = ['0174_warehouse_stock.sql', '0175_shipments.sql'];

describe('migracje 0174-0175 (W47, logistyka i magazyn)', () => {
  it('istnieja w przydzielonym zakresie', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(FILES));
  });

  it('stan nie schodzi ponizej zera: CHECK reserved <= on_hand, rezerwacja unikalna po (order_ref, sku)', () => {
    const sql = read('0174_warehouse_stock.sql');
    expect(sql).toMatch(/CHECK \(reserved <= on_hand\)/);
    expect(sql).toMatch(/on_hand\s+integer NOT NULL DEFAULT 0 CHECK \(on_hand >= 0\)/);
    expect(sql).toMatch(/PRIMARY KEY \(order_ref, sku\)/);
  });

  it('idempotencja: przesylka po order_ref, protokol i zwrot po shipment_id', () => {
    const sql = read('0175_shipments.sql');
    expect(sql).toMatch(/order_ref\s+text NOT NULL UNIQUE/);
    expect(sql).toMatch(/damage_protocols[\s\S]*shipment_id\s+uuid NOT NULL UNIQUE/);
    expect(sql).toMatch(/return_pickups[\s\S]*shipment_id\s+uuid NOT NULL UNIQUE/);
  });

  it('uprawnienia: bez DELETE, UPDATE tylko wybranych kolumn', () => {
    const all = FILES.map(read).join('\n');
    expect(all).not.toMatch(/DELETE ON/);
    expect(all).toMatch(/GRANT UPDATE \(on_hand, reserved\) ON warehouse_stock TO app_rw/);
    expect(all).not.toMatch(/GRANT UPDATE \(order_ref|GRANT UPDATE \(shipment_id/);
  });

  it('kazda kolumna tekstowa jest na allowliscie', () => {
    for (const f of FILES) {
      const sql = read(f).replace(/--.*$/gm, '');
      for (const t of sql.matchAll(/CREATE TABLE (\w+)\s*\(([\s\S]*?)\n\);/g)) {
        for (const line of t[2]!.split('\n')) {
          const c = line.match(/^\s+(\w+)\s+text\b/);
          if (c) expect(ALLOWED_TEXT_COLUMNS).toContain(`${t[1]}.${c[1]}`);
        }
      }
    }
  });
});
