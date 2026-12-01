import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResearchTopicPicker } from '@/components/ResearchTopicPicker';

const mocks = vi.hoisted(() => ({
  listResearchTopics: vi.fn(),
}));

vi.mock('@/api/research-topics', () => ({
  listResearchTopics: mocks.listResearchTopics,
}));

describe('ResearchTopicPicker', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('refreshes topics whenever the picker opens so newly created topics appear', async () => {
    const user = userEvent.setup();
    mocks.listResearchTopics
      .mockResolvedValueOnce({
        items: [{ id: 'topic-1', name: '半导体研究', tags: ['半导体'], createdAt: '', updatedAt: '' }],
      })
      .mockResolvedValueOnce({
        items: [
          { id: 'topic-1', name: '半导体研究', tags: ['半导体'], createdAt: '', updatedAt: '' },
          { id: 'topic-2', name: '新建专题', tags: ['算力'], createdAt: '', updatedAt: '' },
        ],
      });

    render(
      <ResearchTopicPicker
        ariaLabel="选择研究专题"
        onSelect={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: '选择研究专题' }));

    expect(await screen.findByRole('option', { name: /新建专题/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新建专题' })).not.toBeInTheDocument();
    expect(mocks.listResearchTopics).toHaveBeenCalledTimes(2);
  });
});
