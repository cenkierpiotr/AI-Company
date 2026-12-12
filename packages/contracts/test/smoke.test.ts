import { describe, expect, it } from 'vitest';
import { VERSION } from '../src/index.js';

describe('@acos/contracts', () => {
  it('eksportuje VERSION', () => {
    expect(VERSION).toBe('0.0.0');
  });
});
