import { describe, expect, it } from 'vitest';
import { buildSummary } from '../../../server/src/api/dto/note.dto';

describe('buildSummary', () => {
  it('turns rich Markdown into a readable list summary', () => {
    const markdown = `## 今天
* 单独
* 打完
1. 带娃的
2. 带娃的 带娃的

\`\`\`sh
ls -al
\`\`\`

***
<https://example.com> | nidwa | dwa <br />
| 名称 | 数值 |
|:-----|-----:|
| PE | 12.5 |`;

    expect(buildSummary(markdown)).toBe(
      '今天 单独 打完 带娃的 带娃的 带娃的 ls -al https://example.com · nidwa · dwa 名称 · 数值 PE · 12.5',
    );
  });

  it('keeps link labels but removes formatting and link destinations', () => {
    expect(buildSummary('**关注 [示例银行](https://example.com/bank)** 和 `ROE`')).toBe(
      '关注 示例银行 和 ROE',
    );
  });

  it('limits the plain-text summary to 140 characters', () => {
    const summary = buildSummary(`# 标题\n${'正文'.repeat(80)}`);

    expect(summary).toHaveLength(143);
    expect(summary.endsWith('...')).toBe(true);
    expect(summary).not.toContain('#');
  });
});
