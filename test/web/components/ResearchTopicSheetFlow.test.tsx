import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ResearchTopicSheetFlow } from '@/components/ResearchTopicSheetFlow';

vi.mock('@/pages/ResearchTopicChatPage', () => ({
  ResearchTopicChatPage: ({ active, topicId, continuingFlow }: { active?: boolean; topicId: string; continuingFlow?: boolean }) => (
    <div
      data-testid="research-topic-chat"
      data-active={String(active)}
      data-topic-id={topicId}
      data-continuing-flow={String(continuingFlow)}
    />
  ),
}));

vi.mock('@/pages/ResearchTopicCreatePage', () => ({
  ResearchTopicCreatePage: () => <div data-testid="research-topic-create" />,
}));

vi.mock('@/pages/ResearchTopicsPage', () => ({
  ResearchTopicsPage: () => <div data-testid="research-topics" />,
}));

describe('ResearchTopicSheetFlow', () => {
  it('keeps an active topic chat mounted while the sheet is closed', () => {
    const props = {
      fullscreen: false,
      initialTopicId: 'topic-1',
      onExpandFullscreen: vi.fn(),
      onClose: vi.fn(),
    };
    const { rerender } = render(<ResearchTopicSheetFlow {...props} open />);
    const chat = screen.getByTestId('research-topic-chat');
    expect(chat).toHaveAttribute('data-active', 'true');
    expect(chat).toHaveAttribute('data-topic-id', 'topic-1');
    expect(chat).toHaveAttribute('data-continuing-flow', 'true');

    rerender(<ResearchTopicSheetFlow {...props} open={false} />);
    expect(screen.getByTestId('research-topic-chat')).toBe(chat);
    expect(chat).toHaveAttribute('data-active', 'false');

    rerender(<ResearchTopicSheetFlow {...props} open />);
    expect(screen.getByTestId('research-topic-chat')).toBe(chat);
    expect(chat).toHaveAttribute('data-active', 'true');
  });
});
