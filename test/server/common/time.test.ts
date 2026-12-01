import { describe, expect, it } from 'vitest';
import {
  formatBeijingDateTime,
  normalizeLocalDateTime,
  parseBeijingDateTime,
  toLocalIsoString,
} from '../../../server/src/common/time';

describe('Beijing time helpers', () => {
  it('formats instants in Beijing time regardless of the server timezone', () => {
    const instant = new Date('2026-07-12T16:00:05.000Z');
    expect(formatBeijingDateTime(instant)).toBe('2026-07-13 00:00:05');
    expect(toLocalIsoString(instant)).toBe('2026-07-13T00:00:05+08:00');
  });

  it('interprets offset-free input as Beijing time', () => {
    expect(parseBeijingDateTime('2026-07-07 00:00:00')?.toISOString())
      .toBe('2026-07-06T16:00:00.000Z');
  });

  it('normalizes timestamps from other offsets to Beijing time', () => {
    expect(normalizeLocalDateTime('2026-07-06T12:00:00-04:00'))
      .toBe('2026-07-07T00:00:00+08:00');
  });
});
