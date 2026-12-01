import { describe, expect, it } from 'vitest';
import { advanceStreamRevealCredit } from '@/utils/stream-reveal';

describe('advanceStreamRevealCredit', () => {
  it('catches up using real elapsed time when reveal callbacks are throttled', () => {
    expect(advanceStreamRevealCredit(0, 80, 1_000)).toEqual({
      stepCount: 80,
      remainingCredit: 0,
    });
  });

  it('keeps fractional reveal credit between callbacks', () => {
    const result = advanceStreamRevealCredit(0.4, 36, 28);

    expect(result.stepCount).toBe(1);
    expect(result.remainingCredit).toBeCloseTo(0.408);
  });

  it('caps a long suspended callback to avoid an oversized render loop', () => {
    expect(advanceStreamRevealCredit(0, 240, 60_000)).toEqual({
      stepCount: 480,
      remainingCredit: 0,
    });
  });
});
