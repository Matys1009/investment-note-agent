import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResearchTopicChatPage } from '@/pages/ResearchTopicChatPage';

const mocks = vi.hoisted(() => ({
  fetchResearchTopic: vi.fn(),
  listResearchTopics: vi.fn(),
  listChatSessions: vi.fn(),
  listAllChatSessions: vi.fn(),
  createChatSession: vi.fn(),
  endChatSession: vi.fn(),
  updateChatSession: vi.fn(),
  deleteChatSession: vi.fn(),
  openNewSession: vi.fn(),
}));

vi.mock('@/api/research-topics', () => ({
  fetchResearchTopic: mocks.fetchResearchTopic,
  listResearchTopics: mocks.listResearchTopics,
}));

vi.mock('@/api/chat', () => ({
  listChatSessions: mocks.listChatSessions,
  listAllChatSessions: mocks.listAllChatSessions,
  createChatSession: mocks.createChatSession,
  endChatSession: mocks.endChatSession,
  updateChatSession: mocks.updateChatSession,
  deleteChatSession: mocks.deleteChatSession,
}));

vi.mock('@/components/InvestmentAssistantSheet', () => ({
  InvestmentAssistantPanel: ({
    active,
    header,
    resumeSessionId,
    initialSnapshot,
    onSnapshotChange,
    onOpenTopic,
    onClearTopic,
    topicName,
    welcomeContent,
  }: {
    active?: boolean;
    header: (actions: { openNewSession: () => void }) => React.ReactNode;
    resumeSessionId?: string;
    initialSnapshot?: { sessionId?: string };
    onSnapshotChange?: (snapshot: { sessionId?: string }) => void;
    onOpenTopic?: (topicId: string, snapshot: { sessionId?: string }, topic?: { id: string; name: string; tags: string[]; createdAt: string; updatedAt: string }) => void;
    onClearTopic?: () => void;
    topicName?: string;
    welcomeContent?: (onSelect: (value: string) => void) => React.ReactNode;
  }) => (
    <div
      data-testid="topic-assistant-panel"
      data-active={String(active)}
      data-session-id={resumeSessionId ?? 'new'}
      data-snapshot-session-id={initialSnapshot?.sessionId ?? 'none'}
    >
      {header({ openNewSession: mocks.openNewSession })}
      {welcomeContent?.(() => undefined)}
      <button
        type="button"
        aria-label={`切换研究专题，当前${topicName ?? '专题研究'}`}
        onClick={() => onOpenTopic?.(
          'topic-2',
          { sessionId: resumeSessionId },
          { id: 'topic-2', name: '黄金研究', tags: ['黄金'], createdAt: '', updatedAt: '' },
        )}
      >
        {topicName ?? '专题研究'}
      </button>
      {onClearTopic && <button type="button" onClick={onClearTopic} aria-label={`关闭专题研究${topicName ?? ''}`}>关闭专题</button>}
      <button type="button" onClick={() => onSnapshotChange?.({})}>模拟保持初始状态</button>
      <button type="button" onClick={() => onSnapshotChange?.({ sessionId: 'created-session' })}>模拟创建会话</button>
    </div>
  ),
}));

describe('ResearchTopicChatPage', () => {
  beforeEach(() => {
    mocks.listResearchTopics.mockResolvedValue({ items: [] });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it('keeps the assistant panel mounted but inactive while hidden', async () => {
    mocks.fetchResearchTopic.mockResolvedValue({
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '',
      updatedAt: '',
    });
    mocks.listChatSessions.mockResolvedValue({ items: [] });
    mocks.listAllChatSessions.mockResolvedValue({ items: [] });
    const props = {
      topicId: 'topic-1',
      fullscreen: false,
      onExpandFullscreen: vi.fn(),
      onBackToTopics: vi.fn(),
      onClose: vi.fn(),
    };
    const { rerender } = render(<ResearchTopicChatPage {...props} active />);
    const panel = await screen.findByTestId('topic-assistant-panel');
    expect(panel).toHaveAttribute('data-active', 'true');

    rerender(<ResearchTopicChatPage {...props} active={false} />);
    expect(screen.getByTestId('topic-assistant-panel')).toBe(panel);
    expect(panel).toHaveAttribute('data-active', 'false');
    expect(document.querySelector('.research-topic-sheet-overlay')).toHaveStyle({ display: 'none' });

    rerender(<ResearchTopicChatPage {...props} active />);
    expect(screen.getByTestId('topic-assistant-panel')).toBe(panel);
    expect(panel).toHaveAttribute('data-active', 'true');
  });

  it('shows expansion in half screen and new-session in full screen', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onBackToTopics = vi.fn();
    const onSelectTopic = vi.fn();
    const onExitTopicMode = vi.fn();
    mocks.fetchResearchTopic.mockResolvedValue({
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '',
      updatedAt: '',
    });
    mocks.listResearchTopics.mockResolvedValue({
      items: [
        { id: 'topic-1', name: '半导体研究', tags: ['半导体'], createdAt: '', updatedAt: '' },
        { id: 'topic-2', name: '黄金研究', tags: ['黄金'], createdAt: '', updatedAt: '' },
      ],
    });
    mocks.listChatSessions.mockResolvedValue({
      items: [{
        id: 'session-1',
        title: '设备产业链分析',
        topicId: 'topic-1',
        pinned: false,
        createdAt: '',
        updatedAt: '',
        lastMessage: '关注订单验证',
        lastMessageAt: '',
        messageCount: 2,
      }],
    });
    mocks.createChatSession.mockResolvedValue({
      id: 'topic-session-new',
      title: '投资专题对话',
      topicId: 'topic-1',
      pinned: false,
      createdAt: '',
      updatedAt: '',
    });

    const { rerender } = render(
      <ResearchTopicChatPage
        topicId="topic-1"
        fullscreen={false}
        onExpandFullscreen={vi.fn()}
        onBackToTopics={onBackToTopics}
        onSelectTopic={onSelectTopic}
        onExitTopicMode={onExitTopicMode}
        onClose={onClose}
      />,
    );

    const sheet = await screen.findByLabelText('半导体研究专题问答');
    const sheetQueries = within(sheet);
    expect(sheet).toHaveClass('investment-assistant-sheet', 'research-topic-half-sheet');
    expect(sheetQueries.queryByRole('button', { name: '历史会话' })).not.toBeInTheDocument();
    expect(sheetQueries.queryByRole('button', { name: '新建会话' })).not.toBeInTheDocument();
    expect(sheetQueries.getByText('半导体研究', { selector: '.research-topic-sheet-name' })).toBeInTheDocument();
    expect(sheetQueries.queryByRole('button', { name: '切换研究专题' })).not.toBeInTheDocument();
    expect(sheetQueries.getByRole('button', { name: '切换研究专题，当前半导体研究' })).toBeInTheDocument();
    expect(sheetQueries.getByRole('button', { name: '关闭专题研究半导体研究' })).toBeInTheDocument();
    expect(sheetQueries.getByRole('button', { name: '扩展到全屏' })).toBeInTheDocument();
    expect(sheetQueries.getByRole('button', { name: '关闭' })).toBeInTheDocument();
    expect(sheetQueries.getByText('Hi，我是您的专题研究助手。')).toHaveClass('investment-assistant-greeting');
    expect(sheetQueries.getByRole('button', { name: '帮我梳理这个专题的核心投资逻辑' })).toHaveClass(
      'investment-assistant-suggestion',
    );

    rerender(
      <ResearchTopicChatPage
        topicId="topic-1"
        fullscreen
        onExpandFullscreen={vi.fn()}
        onBackToTopics={onBackToTopics}
        onSelectTopic={onSelectTopic}
        onExitTopicMode={onExitTopicMode}
        onClose={onClose}
      />,
    );
    expect(sheet).toHaveClass('is-fullscreen');
    expect(sheet).toHaveStyle({ height: 'var(--app-viewport-height)' });
    expect(sheetQueries.queryByRole('button', { name: '退出全屏' })).not.toBeInTheDocument();
    expect(sheetQueries.queryByRole('button', { name: '扩展到全屏' })).not.toBeInTheDocument();
    expect(sheetQueries.getByRole('button', { name: '打开历史会话' })).toBeInTheDocument();
    expect(sheetQueries.queryByRole('button', { name: '切换研究专题' })).not.toBeInTheDocument();
    expect(sheetQueries.getByRole('button', { name: '新建当前专题会话' })).toBeInTheDocument();
    expect(sheetQueries.getByText('Hi，我是您的专题研究助手。')).toHaveClass('investment-assistant-greeting');
    expect(sheetQueries.getByRole('button', { name: '帮我梳理这个专题的核心投资逻辑' })).toHaveClass(
      'investment-assistant-suggestion',
    );

    await user.click(sheetQueries.getByRole('button', { name: '切换研究专题，当前半导体研究' }));
    expect(onSelectTopic).toHaveBeenCalledWith(expect.objectContaining({ id: 'topic-2', name: '黄金研究' }));
    expect(onBackToTopics).not.toHaveBeenCalled();

    await user.click(sheetQueries.getByRole('button', { name: '关闭专题研究半导体研究' }));
    expect(onExitTopicMode).toHaveBeenCalledOnce();

    await user.click(sheetQueries.getByRole('button', { name: '新建当前专题会话' }));
    expect(mocks.createChatSession).toHaveBeenCalledWith('投资专题对话', 'topic-1');
    expect(mocks.openNewSession).toHaveBeenCalledOnce();
    expect(screen.getByTestId('topic-assistant-panel')).toHaveAttribute('data-session-id', 'topic-session-new');
    expect(sheet).toHaveClass('is-fullscreen');

    await user.click(sheetQueries.getByRole('button', { name: '关闭' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem('investmentAssistantLastAssistantMode')).toBe(JSON.stringify({
      mode: 'topic',
      topicId: 'topic-1',
    }));
  });

  it('keeps the current topic session when creating a replacement fails', async () => {
    const user = userEvent.setup();
    mocks.fetchResearchTopic.mockResolvedValue({
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '',
      updatedAt: '',
    });
    mocks.listChatSessions.mockResolvedValue({
      items: [{
        id: 'topic-session-current',
        title: '设备产业链分析',
        topicId: 'topic-1',
        pinned: false,
        createdAt: '',
        updatedAt: '',
        endedAt: null,
        lastMessage: '关注订单验证',
        lastMessageAt: '',
        messageCount: 2,
      }],
    });
    mocks.createChatSession.mockRejectedValue(new Error('创建失败'));

    render(
      <ResearchTopicChatPage
        topicId="topic-1"
        fullscreen
        onExpandFullscreen={vi.fn()}
        onBackToTopics={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: '新建当前专题会话' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('创建失败');
    expect(mocks.openNewSession).not.toHaveBeenCalled();
    expect(screen.getByTestId('topic-assistant-panel')).toHaveAttribute('data-session-id', 'topic-session-current');
  });

  it('does not restore the previous snapshot after creating a new topic session', async () => {
    const user = userEvent.setup();
    sessionStorage.setItem('researchTopicChatState:topic-1', JSON.stringify({
      sessionId: 'topic-session-current',
    }));
    sessionStorage.setItem('researchTopicAssistantSnapshot:topic-1', JSON.stringify({
      sessionId: 'topic-session-current',
    }));
    mocks.fetchResearchTopic.mockResolvedValue({
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '',
      updatedAt: '',
    });
    mocks.createChatSession.mockResolvedValue({
      id: 'topic-session-new',
      title: '投资专题对话',
      topicId: 'topic-1',
      pinned: false,
      createdAt: '',
      updatedAt: '',
    });

    render(
      <ResearchTopicChatPage
        topicId="topic-1"
        fullscreen
        onExpandFullscreen={vi.fn()}
        onBackToTopics={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const panel = await screen.findByTestId('topic-assistant-panel');
    expect(panel).toHaveAttribute('data-session-id', 'topic-session-current');
    expect(panel).toHaveAttribute('data-snapshot-session-id', 'topic-session-current');

    await user.click(screen.getByRole('button', { name: '新建当前专题会话' }));

    expect(screen.getByTestId('topic-assistant-panel')).toHaveAttribute('data-session-id', 'topic-session-new');
    expect(screen.getByTestId('topic-assistant-panel')).toHaveAttribute('data-snapshot-session-id', 'none');
  });

  it('shows the shared history drawer and filters general, topic, and individual-topic sessions', async () => {
    const user = userEvent.setup();
    mocks.fetchResearchTopic.mockResolvedValue({
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '',
      updatedAt: '',
    });
    mocks.listChatSessions.mockResolvedValue({ items: [] });
    mocks.listAllChatSessions.mockResolvedValue({
      items: [{
        id: 'general-session',
        title: '普通估值问答',
        topicId: null,
        topicName: null,
        pinned: false,
        createdAt: '2026-07-30T10:00:00+08:00',
        updatedAt: '2026-07-30T10:05:00+08:00',
        endedAt: '2026-07-30T10:05:00+08:00',
        lastMessage: '普通问答内容',
        lastMessageAt: '2026-07-30T10:05:00+08:00',
        messageCount: 2,
      }, {
        id: 'topic-session-1',
        title: '设备产业链分析',
        topicId: 'topic-1',
        topicName: '半导体研究',
        pinned: false,
        createdAt: '2026-07-29T10:00:00+08:00',
        updatedAt: '2026-07-29T10:05:00+08:00',
        endedAt: '2026-07-29T10:05:00+08:00',
        lastMessage: '关注订单验证',
        lastMessageAt: '2026-07-29T10:05:00+08:00',
        messageCount: 2,
      }, {
        id: 'topic-session-2',
        title: '金价驱动因素',
        topicId: 'topic-2',
        topicName: '黄金研究',
        pinned: false,
        createdAt: '2026-07-28T10:00:00+08:00',
        updatedAt: '2026-07-28T10:05:00+08:00',
        endedAt: '2026-07-28T10:05:00+08:00',
        lastMessage: '关注实际利率',
        lastMessageAt: '2026-07-28T10:05:00+08:00',
        messageCount: 2,
      }],
    });

    render(
      <ResearchTopicChatPage
        topicId="topic-1"
        fullscreen
        onExpandFullscreen={vi.fn()}
        onBackToTopics={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: '打开历史会话' }));
    expect(mocks.listAllChatSessions).toHaveBeenCalledOnce();
    expect(await screen.findByText('历史会话', { selector: '.assistant-history-title span' })).toBeInTheDocument();
    const filter = screen.getByRole('button', { name: '筛选历史会话，当前全部会话' });
    expect(screen.getByText('普通估值问答')).toBeInTheDocument();
    expect(screen.getByText('设备产业链分析')).toBeInTheDocument();
    expect(screen.getByText('金价驱动因素')).toBeInTheDocument();

    await user.click(filter);
    await user.click(screen.getByRole('option', { name: '投资助手问答' }));
    expect(screen.getByText('普通估值问答')).toBeInTheDocument();
    expect(screen.queryByText('设备产业链分析')).not.toBeInTheDocument();

    await user.click(filter);
    await user.click(screen.getByRole('option', { name: '专题研究助手' }));
    expect(screen.queryByText('普通估值问答')).not.toBeInTheDocument();
    expect(screen.getByText('设备产业链分析')).toBeInTheDocument();
    expect(screen.getByText('金价驱动因素')).toBeInTheDocument();

    await user.click(filter);
    await user.click(screen.getByRole('option', { name: '半导体研究' }));
    expect(screen.getByText('设备产业链分析')).toBeInTheDocument();
    expect(screen.queryByText('金价驱动因素')).not.toBeInTheDocument();
    await user.click(screen.getByText('设备产业链分析').closest('button')!);
    expect(screen.getByTestId('topic-assistant-panel')).toHaveAttribute('data-session-id', 'topic-session-1');
  });

  it('restores the initial state instead of falling through to a later history session', async () => {
    const user = userEvent.setup();
    mocks.fetchResearchTopic.mockResolvedValue({
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '',
      updatedAt: '',
    });
    mocks.listChatSessions.mockResolvedValueOnce({ items: [] });

    const first = render(
      <ResearchTopicChatPage
        topicId="topic-1"
        fullscreen={false}
        onExpandFullscreen={vi.fn()}
        onBackToTopics={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByTestId('topic-assistant-panel')).toHaveAttribute('data-session-id', 'new');
    await user.click(screen.getByRole('button', { name: '模拟保持初始状态' }));
    first.unmount();

    mocks.listChatSessions.mockResolvedValue({
      items: [{
        id: 'later-session',
        title: '稍后出现的会话',
        topicId: 'topic-1',
        pinned: false,
        createdAt: '',
        updatedAt: '',
        lastMessage: '历史内容',
        lastMessageAt: '',
        messageCount: 2,
      }],
    });

    render(
      <ResearchTopicChatPage
        topicId="topic-1"
        fullscreen={false}
        onExpandFullscreen={vi.fn()}
        onBackToTopics={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByTestId('topic-assistant-panel')).toHaveAttribute('data-session-id', 'new');
    expect(mocks.listChatSessions).toHaveBeenCalledTimes(1);
  });

  it('restores the created session per topic without leaking it to another topic', async () => {
    const user = userEvent.setup();
    mocks.fetchResearchTopic.mockImplementation(async (topicId: string) => ({
      id: topicId,
      name: topicId === 'topic-1' ? '半导体研究' : '新能源研究',
      tags: [],
      createdAt: '',
      updatedAt: '',
    }));
    mocks.listChatSessions.mockResolvedValue({ items: [] });

    const first = render(
      <ResearchTopicChatPage
        topicId="topic-1"
        fullscreen={false}
        onExpandFullscreen={vi.fn()}
        onBackToTopics={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: '模拟创建会话' }));
    first.unmount();

    const second = render(
      <ResearchTopicChatPage
        topicId="topic-2"
        fullscreen={false}
        onExpandFullscreen={vi.fn()}
        onBackToTopics={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(await screen.findByTestId('topic-assistant-panel')).toHaveAttribute('data-session-id', 'new');
    second.unmount();

    render(
      <ResearchTopicChatPage
        topicId="topic-1"
        fullscreen={false}
        onExpandFullscreen={vi.fn()}
        onBackToTopics={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(await screen.findByTestId('topic-assistant-panel')).toHaveAttribute('data-session-id', 'created-session');
  });
});
