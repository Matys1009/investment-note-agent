import { describe, expect, it } from 'vitest';
import { buildNotePreview, markdownToPlainText } from '@/utils/note-preview';

describe('buildNotePreview', () => {
  it('builds a clean preview from Markdown content instead of a stale summary', () => {
    const preview = buildNotePreview(
      '## 今天\n* 单独\n* 打完\n```sh\nls -al\n```\n| 名称 | 数值 |\n|---|---|',
      '## 这是服务端返回的旧摘要',
    );

    expect(preview).toBe('今天 单独 打完 ls -al 名称 · 数值');
    expect(preview).not.toContain('#');
    expect(preview).not.toContain('```');
  });

  it('also cleans the fallback summary when Markdown content is empty', () => {
    expect(buildNotePreview('', '**录音摘要** <br /> 已完成')).toBe('录音摘要 已完成');
  });

  it('can return the full cleaned text for CSS-truncated UI previews', () => {
    expect(markdownToPlainText('### 角色共识\n三个成功角色（**估值分析师**、[行业分析师](https://example.com)）'))
      .toBe('角色共识 三个成功角色（估值分析师、行业分析师）');
  });
});
