import { describe, expect, it } from 'vitest';
import { buildChatHistoryPreview } from '@/utils/chat-history-preview';

describe('buildChatHistoryPreview', () => {
  it('turns assistant Markdown into a clean single-line history preview', () => {
    expect(buildChatHistoryPreview(
      '### 角色共识\n- 三个成功角色（**估值分析师**、[行业分析师](https://example.com)）[1][C2]',
    )).toBe('角色共识 三个成功角色（估值分析师、行业分析师）');
  });
});
