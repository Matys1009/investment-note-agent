import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResearchTopicCreatePage } from '@/pages/ResearchTopicCreatePage';

const mocks = vi.hoisted(() => ({
  listResearchTopicTags: vi.fn(),
  createResearchTopic: vi.fn(),
  updateResearchTopic: vi.fn(),
}));

vi.mock('@/api/research-topics', () => ({
  listResearchTopicTags: mocks.listResearchTopicTags,
  createResearchTopic: mocks.createResearchTopic,
  updateResearchTopic: mocks.updateResearchTopic,
}));

describe('ResearchTopicCreatePage', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('returns to topic research and closes through local callbacks', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const onClose = vi.fn();
    mocks.listResearchTopicTags.mockResolvedValue({ total: 0, items: [] });

    render(
      <ResearchTopicCreatePage
        fullscreen={false}
        onExpandFullscreen={vi.fn()}
        onClose={onClose}
        onBack={onBack}
        onCreated={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: '返回投资专题' }));
    expect(onBack).toHaveBeenCalledOnce();

    await user.click(await screen.findByRole('button', { name: '关闭' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('searches existing tags, selects up to the topic input, and enters the created topic', async () => {
    const user = userEvent.setup();
    mocks.listResearchTopicTags.mockResolvedValue({
      total: 2,
      items: [
        { id: 'ai', name: 'AI算力', noteCount: 28 },
        { id: 'chip', name: '半导体', noteCount: 21 },
      ],
    });
    mocks.createResearchTopic.mockResolvedValue({ id: 'topic-1', name: '半导体研究', tags: ['半导体'] });
    const onCreated = vi.fn();

    render(
      <ResearchTopicCreatePage
        fullscreen={false}
        onExpandFullscreen={vi.fn()}
        onClose={vi.fn()}
        onBack={vi.fn()}
        onCreated={onCreated}
      />,
    );

    expect(screen.getByRole('region', { name: '新建专题' }))
      .toHaveClass('investment-assistant-sheet', 'research-topic-half-sheet', 'research-topic-create-sheet');
    expect(screen.getByRole('button', { name: '返回投资专题' })).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('例如：AI 算力投资研究'), '半导体研究');
    await user.type(screen.getByPlaceholderText('搜索已有标签'), '半导体');
    await user.click(await screen.findByRole('button', { name: /半导体.*21.*篇笔记/ }));
    await user.click(screen.getByRole('button', { name: '创建并进入' }));

    await waitFor(() => expect(mocks.createResearchTopic).toHaveBeenCalledWith({
      name: '半导体研究',
      tags: ['半导体'],
    }));
    expect(onCreated).toHaveBeenCalledWith('topic-1');
  });

  it('prefills and updates the matching topic', async () => {
    const user = userEvent.setup();
    const topic = {
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '',
      updatedAt: '',
    };
    mocks.listResearchTopicTags.mockResolvedValue({
      total: 2,
      items: [
        { id: 'chip', name: '半导体', noteCount: 21 },
        { id: 'ai', name: 'AI算力', noteCount: 28 },
      ],
    });
    mocks.updateResearchTopic.mockResolvedValue({ ...topic, name: '芯片研究' });
    const onUpdated = vi.fn();

    render(
      <ResearchTopicCreatePage
        fullscreen={false}
        topic={topic}
        onExpandFullscreen={vi.fn()}
        onClose={vi.fn()}
        onBack={vi.fn()}
        onUpdated={onUpdated}
      />,
    );

    const editSheet = screen.getByRole('region', { name: '编辑专题' });
    const nameInput = within(editSheet).getByDisplayValue('半导体研究');
    await user.clear(nameInput);
    await user.type(nameInput, '芯片研究');
    await user.click(within(editSheet).getByRole('button', { name: '保存' }));

    await waitFor(() => expect(mocks.updateResearchTopic).toHaveBeenCalledWith('topic-1', {
      name: '芯片研究',
      tags: ['半导体'],
    }));
    expect(onUpdated).toHaveBeenCalledWith({ ...topic, name: '芯片研究' });
  });
});
