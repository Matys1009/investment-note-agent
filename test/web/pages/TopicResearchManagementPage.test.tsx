import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { TopicResearchManagementPage } from '@/pages/TopicResearchManagementPage';

const mocks = vi.hoisted(() => ({
  listResearchTopics: vi.fn(),
  listResearchTopicNotes: vi.fn(),
  listResearchTopicTags: vi.fn(),
  deleteResearchTopic: vi.fn(),
  createResearchTopic: vi.fn(),
  updateResearchTopic: vi.fn(),
  fetchResearchTopic: vi.fn(),
}));

vi.mock('@/api/research-topics', () => ({
  ...mocks,
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.search}</div>;
}

describe('TopicResearchManagementPage', () => {
  const originalElementScrollTo = HTMLElement.prototype.scrollTo;
  const originalWindowScrollTo = window.scrollTo;

  beforeEach(() => {
    HTMLElement.prototype.scrollTo = vi.fn();
    window.scrollTo = vi.fn();
  });

  afterEach(() => {
    cleanup();
    sessionStorage.clear();
    HTMLElement.prototype.scrollTo = originalElementScrollTo;
    window.scrollTo = originalWindowScrollTo;
    vi.clearAllMocks();
  });

  it('lists topics and expands their notes without a separate topic chat button', async () => {
    const user = userEvent.setup();
    const topic = {
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体', '算力'],
      createdAt: '2026-07-01',
      updatedAt: '2026-07-02',
    };
    mocks.listResearchTopics.mockResolvedValue({ items: [topic] });
    mocks.listResearchTopicNotes.mockResolvedValue({
      total: 1,
      items: [{
        id: 'note-1',
        noteType: 'text',
        sourceType: 'user',
        sourceName: null,
        status: 'active',
        title: '先进制程跟踪',
        tags: ['半导体'],
        contentMarkdown: '核心笔记内容',
        audioPath: null,
        transcript: null,
        publishedAt: null,
        createdAt: '2026-07-01',
        updatedAt: '2026-07-02',
        summary: '核心笔记内容',
        audioLength: null,
      }],
    });

    render(
      <MemoryRouter initialEntries={['/topic-research']}>
        <LocationProbe />
        <TopicResearchManagementPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('半导体研究')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '投资助手专题研究' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '展开专题：半导体研究' }));
    const notes = await screen.findByLabelText('半导体研究的笔记列表');
    expect(within(notes).getByRole('link', { name: /先进制程跟踪/ }))
      .toHaveAttribute('href', '/notes/note-1?from=topic-research');
    expect(await screen.findByText('1 篇')).toHaveClass('topic-management-card-note-count');
    expect(within(notes).queryByText(/共 1 篇笔记/)).not.toBeInTheDocument();
    expect(within(notes).queryByRole('button', { name: /进入专题问答/ })).not.toBeInTheDocument();
    expect(mocks.listResearchTopicNotes).toHaveBeenCalledWith('topic-1');
  });

  it('opens a requested topic chat through the consolidated topic research route', async () => {
    const user = userEvent.setup();
    const topic = {
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '2026-07-01',
      updatedAt: '2026-07-02',
    };
    mocks.listResearchTopics.mockResolvedValue({ items: [topic] });

    mocks.fetchResearchTopic.mockResolvedValue(topic);
    render(
      <MemoryRouter initialEntries={['/topic-research?topicId=topic-1']}>
        <LocationProbe />
        <TopicResearchManagementPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(mocks.fetchResearchTopic).toHaveBeenCalledWith('topic-1'));
    const sheet = await screen.findByRole('region', { name: '半导体研究专题问答' });
    expect(sheet).not.toHaveClass('is-fullscreen');

    await user.click(await within(sheet).findByRole('button', { name: '扩展到全屏' }));
    await waitFor(() => expect(screen.getByTestId('location'))
      .toHaveTextContent('/topic-research?topicId=topic-1&fullscreen=1'));
    expect(sheet).toHaveClass('is-fullscreen');
  });

  it('opens edit management and deletes a topic without deleting notes', async () => {
    const user = userEvent.setup();
    const topic = {
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '',
      updatedAt: '',
    };
    mocks.listResearchTopics.mockResolvedValue({ items: [topic] });
    mocks.listResearchTopicTags.mockResolvedValue({
      total: 1,
      items: [{ id: 'tag-1', name: '半导体', noteCount: 3 }],
    });
    mocks.deleteResearchTopic.mockResolvedValue({ success: true });

    render(
      <MemoryRouter initialEntries={['/topic-research']}>
        <TopicResearchManagementPage />
      </MemoryRouter>,
    );

    await user.click(await screen.findByRole('button', { name: '专题操作：半导体研究' }));
    await user.click(screen.getByRole('menuitem', { name: '编辑专题：半导体研究' }));
    expect(await screen.findByRole('region', { name: '编辑专题' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '返回投资专题' }));

    await user.click(screen.getByRole('button', { name: '专题操作：半导体研究' }));
    await user.click(screen.getByRole('menuitem', { name: '删除专题：半导体研究' }));
    expect(screen.getByText(/确定要删除专题/)).toHaveTextContent('半导体研究');
    await user.click(screen.getByRole('button', { name: '删除' }));

    await waitFor(() => expect(mocks.deleteResearchTopic).toHaveBeenCalledWith('topic-1'));
    expect(screen.queryByText('半导体研究')).not.toBeInTheDocument();
    expect(screen.getByText('还没有专题')).toBeInTheDocument();
  });

  it('opens the topic research Q&A half sheet directly from the floating InvestmentAssistant entry', async () => {
    const user = userEvent.setup();
    mocks.listResearchTopics.mockResolvedValue({
      items: [{
        id: 'topic-1',
        name: '半导体研究',
        tags: ['半导体'],
        createdAt: '',
        updatedAt: '',
      }],
    });

    render(
      <MemoryRouter initialEntries={['/topic-research']}>
        <TopicResearchManagementPage />
      </MemoryRouter>,
    );

    const assistantButton = await screen.findByRole('button', { name: '打开专题研究助手' });
    expect(assistantButton).toHaveClass('topic-research-assistant-fab');
    expect(screen.queryByRole('button', { name: '录音' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '文字' })).not.toBeInTheDocument();

    await user.click(assistantButton);
    expect(screen.queryByRole('button', { name: '打开专题研究助手' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '专题研究' })).not.toBeInTheDocument();
    const sheet = await screen.findByRole('region', { name: '专题研究问答' });
    expect(sheet).toHaveClass('research-topic-half-sheet');
    expect(sheet).not.toHaveClass('is-fullscreen');
    expect(within(sheet).getByText('Hi，我是您的专题研究助手。')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: '选择研究专题' })).toBeInTheDocument();
  });

  it('keeps the current topic assistant mounted and resumes it after closing and reopening', async () => {
    const user = userEvent.setup();
    const topic = {
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '',
      updatedAt: '',
    };
    mocks.listResearchTopics.mockResolvedValue({ items: [topic] });
    mocks.fetchResearchTopic.mockResolvedValue(topic);

    render(
      <MemoryRouter initialEntries={['/topic-research?topicId=topic-1']}>
        <TopicResearchManagementPage />
      </MemoryRouter>,
    );

    const sheet = await screen.findByRole('region', { name: '半导体研究专题问答' });
    expect(sheet).toHaveClass('is-flow-transition');
    await user.click(await within(sheet).findByRole('button', { name: '关闭' }));
    await user.click(await screen.findByRole('button', { name: '打开专题研究助手' }));

    expect(await screen.findByRole('region', { name: '半导体研究专题问答' })).toBe(sheet);
  });

  it('restores the last topic after leaving and remounting the topic research page', async () => {
    const user = userEvent.setup();
    const topic = {
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '',
      updatedAt: '',
    };
    mocks.listResearchTopics.mockResolvedValue({ items: [topic] });
    mocks.fetchResearchTopic.mockResolvedValue(topic);

    const firstRender = render(
      <MemoryRouter initialEntries={['/topic-research?topicId=topic-1']}>
        <TopicResearchManagementPage />
      </MemoryRouter>,
    );
    await screen.findByRole('region', { name: '半导体研究专题问答' });
    firstRender.unmount();

    render(
      <MemoryRouter initialEntries={['/topic-research']}>
        <TopicResearchManagementPage />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole('button', { name: '打开专题研究助手' }));

    expect(await screen.findByRole('region', { name: '半导体研究专题问答' })).toBeInTheDocument();
  });

  it('falls back to the topic chooser when the last used topic has been deleted', async () => {
    const user = userEvent.setup();
    sessionStorage.setItem('lastResearchTopicAssistantTopicId', 'deleted-topic');
    mocks.listResearchTopics.mockResolvedValue({ items: [] });
    mocks.fetchResearchTopic.mockRejectedValue(new Error('404: 专题不存在'));

    render(
      <MemoryRouter initialEntries={['/topic-research']}>
        <TopicResearchManagementPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(mocks.fetchResearchTopic).toHaveBeenCalledWith('deleted-topic'));
    await user.click(await screen.findByRole('button', { name: '打开专题研究助手' }));

    const sheet = await screen.findByRole('region', { name: '专题研究问答' });
    expect(within(sheet).getByRole('button', { name: '选择研究专题' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /deleted-topic专题问答/ })).not.toBeInTheDocument();
  });

  it('returns to and reopens the InvestmentAssistant half sheet when topic research came from the sheet', async () => {
    const user = userEvent.setup();
    const topic = { id: 'topic-1', name: '半导体研究', tags: ['半导体'], createdAt: '', updatedAt: '' };
    mocks.listResearchTopics.mockResolvedValue({ items: [topic] });
    mocks.fetchResearchTopic.mockResolvedValue(topic);

    render(
      <MemoryRouter initialEntries={[{
        pathname: '/topic-research',
        search: '?topicId=topic-1',
        state: { researchAssistantReturn: { surface: 'sheet', path: '/notes' } },
      }]}>
        <LocationProbe />
        <TopicResearchManagementPage />
      </MemoryRouter>,
    );

    const sheet = await screen.findByRole('region', { name: '半导体研究专题问答' });
    await user.click(await within(sheet).findByRole('button', { name: '关闭' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/notes');
    expect(sessionStorage.getItem('investmentAssistantReturnToChat')).toBe('1');
  });

  it('returns to the full InvestmentAssistant page when topic research came from the full page', async () => {
    const user = userEvent.setup();
    const topic = { id: 'topic-1', name: '半导体研究', tags: ['半导体'], createdAt: '', updatedAt: '' };
    mocks.listResearchTopics.mockResolvedValue({ items: [topic] });
    mocks.fetchResearchTopic.mockResolvedValue(topic);

    render(
      <MemoryRouter initialEntries={[{
        pathname: '/topic-research',
        search: '?topicId=topic-1',
        state: { researchAssistantReturn: { surface: 'page', path: '/assistant' } },
      }]}>
        <LocationProbe />
        <TopicResearchManagementPage />
      </MemoryRouter>,
    );

    const sheet = await screen.findByRole('region', { name: '半导体研究专题问答' });
    await user.click(await within(sheet).findByRole('button', { name: '关闭' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/assistant');
  });
});
