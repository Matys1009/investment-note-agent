import { describe, expect, it } from 'vitest';
import { currentActivityStreak } from '../../../web/src/utils/note-activity';

describe('currentActivityStreak', () => {
  const today = new Date('2026-07-27T00:00:00Z');

  it('returns null when the current natural day has no activity', () => {
    expect(currentActivityStreak([
      { date: '2026-07-24', count: 1 },
      { date: '2026-07-25', count: 1 },
      { date: '2026-07-26', count: 1 },
    ], today)).toBeNull();
  });

  it('returns the streak when the current natural day has activity', () => {
    expect(currentActivityStreak([
      { date: '2026-07-25', count: 1 },
      { date: '2026-07-26', count: 1 },
      { date: '2026-07-27', count: 1 },
    ], today)).toBe(3);
  });
});
