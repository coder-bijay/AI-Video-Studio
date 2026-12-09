import { describe, expect, it } from 'vitest';
import { retryDecision } from './autopilot.service.js';

const now = new Date('2026-12-09T12:00:00Z');
const ago = (min: number) => new Date(now.getTime() - min * 60_000);
const temp = (min: number) => ({ error: 'Busy (temporary)', at: ago(min) });

describe('retryDecision', () => {
  it('never retries a failure that is not temporary', () => {
    expect(retryDecision([{ error: 'The script failed validation', at: ago(60) }], now)).toEqual({
      kind: 'stop',
    });
    expect(retryDecision([], now)).toEqual({ kind: 'stop' });
  });

  it('waits 2, 10, then 30 minutes, then stops', () => {
    expect(retryDecision([temp(1)], now)).toEqual({ kind: 'later', at: ago(-1) });
    expect(retryDecision([temp(2)], now)).toEqual({ kind: 'now' });
    expect(retryDecision([temp(9), temp(20)], now).kind).toBe('later');
    expect(retryDecision([temp(10), temp(20)], now).kind).toBe('now');
    expect(retryDecision([temp(29), temp(40), temp(50)], now).kind).toBe('later');
    expect(retryDecision([temp(30), temp(40), temp(50)], now).kind).toBe('now');
    expect(retryDecision([temp(999), temp(40), temp(50), temp(60)], now).kind).toBe('stop');
  });
});
