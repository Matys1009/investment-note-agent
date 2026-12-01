export interface StreamRevealAdvance {
  stepCount: number;
  remainingCredit: number;
}

const MAX_REVEAL_ELAPSED_MS = 2_000;

export function advanceStreamRevealCredit(
  currentCredit: number,
  revealRate: number,
  elapsedMs: number,
): StreamRevealAdvance {
  const safeElapsedMs = Number.isFinite(elapsedMs)
    ? Math.min(Math.max(elapsedMs, 0), MAX_REVEAL_ELAPSED_MS)
    : 0;
  const nextCredit = currentCredit + revealRate * safeElapsedMs / 1000;
  const stepCount = Math.floor(nextCredit);

  return {
    stepCount,
    remainingCredit: nextCredit - stepCount,
  };
}
