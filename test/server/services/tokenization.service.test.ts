import { describe, expect, it } from 'vitest';
import { TokenizationService } from '../../../server/src/services/tokenization.service';

describe('TokenizationService', () => {
  const service = new TokenizationService();

  it('filters Chinese stop words from FTS queries', () => {
    expect(service.tokenizeForFts('黄金当前价格是抄底机会还是应该继续观望')).toBe(
      '黄金 价格 抄底 观望',
    );
    expect(service.buildFtsOrQuery('黄金当前价格是抄底机会还是应该继续观望')).toBe(
      '"黄金" OR "价格" OR "抄底" OR "观望"',
    );
  });

  it('keeps meaningful financial terms', () => {
    const tokens = service.tokenizeForFts('央行持续增持黄金，实际利率上行压制金价');

    expect(tokens).toContain('央行');
    expect(tokens).toContain('增持');
    expect(tokens).toContain('黄金');
    expect(tokens).toContain('实际');
    expect(tokens).toContain('利率');
    expect(tokens).toContain('金价');
  });
});
