import { writeFileSync } from 'node:fs';
import type { Clock } from '@acos/contracts';

export function writeHeartbeat(file: string, clock: Clock): void {
  writeFileSync(file, String(clock.nowMs()));
}
