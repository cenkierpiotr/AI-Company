import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { writeHeartbeat } from '../src/heartbeat.js';

describe('writeHeartbeat', () => {
  it('zapisuje znacznik czasu z zegara instancji w pliku healthchecka', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'hb-')), 'heartbeat');
    const clock = new FakeClock(new Date(1700000000000));
    writeHeartbeat(file, clock);
    expect(readFileSync(file, 'utf8')).toBe('1700000000000');
    clock.advance(10_000);
    writeHeartbeat(file, clock);
    expect(readFileSync(file, 'utf8')).toBe('1700000010000');
  });
});
