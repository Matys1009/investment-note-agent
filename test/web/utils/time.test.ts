import { describe, expect, it } from 'vitest';

import { computeBeijingPresetRange, formatTimeLabel } from '@/utils/time';

describe('formatTimeLabel', () => {
  it('formats note timestamps with seconds in 24-hour Shanghai time', () => {
    expect(formatTimeLabel('2026-07-12T17:03:00.000Z')).toBe('2026-07-13 01:03:00');
    expect(formatTimeLabel('2026-07-12T16:00:05.000Z')).toBe('2026-07-13 00:00:05');
  });
});

describe('computeBeijingPresetRange', () => {
  it('uses Beijing calendar days and includes exactly seven natural days', () => {
    expect(computeBeijingPresetRange('7d', new Date('2026-07-13T03:34:23.000Z'))).toEqual({
      start: '2026-07-07T00:00:00+08:00',
      end: '2026-07-13T23:59:59.999+08:00',
    });
  });

  it('does not depend on the browser timezone at the Beijing day boundary', () => {
    expect(computeBeijingPresetRange('3d', new Date('2026-07-12T16:00:00.000Z'))).toEqual({
      start: '2026-07-11T00:00:00+08:00',
      end: '2026-07-13T23:59:59.999+08:00',
    });
  });
});
