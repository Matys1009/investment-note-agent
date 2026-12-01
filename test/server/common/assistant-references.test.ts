import { describe, expect, it } from 'vitest';
import { stripAssistantReferenceLabels } from '../../../server/src/common/assistant-references';

describe('assistant reference labels', () => {
  it('strips ASCII, Chinese-bracket and full-width citation variants', () => {
    expect(stripAssistantReferenceLabels(
      '判断一[1]，判断二［１－３］，判断三【Ｃ２】，判断四 [ 2 — 1 ]。',
    )).toBe('判断一，判断二，判断三，判断四。');
  });

  it('leaves unrelated bracketed text intact', () => {
    expect(stripAssistantReferenceLabels('估值区间[高-低]，数组[a, b]。'))
      .toBe('估值区间[高-低]，数组[a, b]。');
  });
});
