import { describe, expect, it } from 'vitest';
import { isProcessConsumerEnabled, startProcessConsumer, type EventSource } from '../../src/process/index.js';

const logger = { warn: () => undefined, error: () => undefined };
const engine = { handle: async () => ({ status: 'no_match' as const }) };

describe('konsument zdarzen: flagi', () => {
  it('wymaga obu flag, domyslnie wylaczony', () => {
    expect(isProcessConsumerEnabled({})).toBe(false);
    expect(isProcessConsumerEnabled({ ACOS_WORKFLOW_ENABLED: '1' })).toBe(false);
    expect(isProcessConsumerEnabled({ ACOS_PROCESS_CONSUMER_ENABLED: '1' })).toBe(false);
    expect(isProcessConsumerEnabled({ ACOS_WORKFLOW_ENABLED: '1', ACOS_PROCESS_CONSUMER_ENABLED: '1' })).toBe(true);
  });

  it('flagi wylaczone: zrodlo nie jest nawet tworzone', async () => {
    let created = 0;
    const r = await startProcessConsumer({ env: {}, engine, logger, source: async () => (created++, { messages: async function* () {}, stop: async () => undefined }) });
    expect(r).toBeUndefined();
    expect(created).toBe(0);
  });

  it('flagi wlaczone: konsument startuje i konczy po wyczerpaniu zrodla', async () => {
    let stopped = 0;
    const source: EventSource = { messages: async function* () {}, stop: async () => void stopped++ };
    const r = await startProcessConsumer({ env: { ACOS_WORKFLOW_ENABLED: '1', ACOS_PROCESS_CONSUMER_ENABLED: '1' }, engine, logger, source: async () => source });
    expect(r).toBeDefined();
    await new Promise((res) => setTimeout(res, 20));
    expect(stopped).toBeGreaterThan(0);
  });
});
