import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InvestmentAssistantSheet } from '@/components/InvestmentAssistantSheet';
import { AssistantPage } from '@/pages/AssistantPage';
import { cancelMobileViewportRestore } from '@/utils/mobile-viewport';

const mocks = vi.hoisted(() => ({
  deleteChatSession: vi.fn(),
  endChatSession: vi.fn(),
  getChatMessages: vi.fn(),
  listChatSessions: vi.fn(),
  updateChatSession: vi.fn(),
  createChatSession: vi.fn(),
  streamChatMessage: vi.fn(),
  fetchSkills: vi.fn(),
  listResearchTopics: vi.fn(),
  fetchResearchTopic: vi.fn(),
}));

vi.mock('@/api/chat', () => ({
  deleteChatSession: mocks.deleteChatSession,
  endChatSession: mocks.endChatSession,
  getChatMessages: mocks.getChatMessages,
  listAllChatSessions: mocks.listChatSessions,
  listChatSessions: mocks.listChatSessions,
  updateChatSession: mocks.updateChatSession,
  createChatSession: mocks.createChatSession,
  streamChatMessage: mocks.streamChatMessage,
}));

vi.mock('@/api/skills', () => ({
  fetchSkills: mocks.fetchSkills,
}));

vi.mock('@/api/research-topics', () => ({
  listResearchTopics: mocks.listResearchTopics,
  fetchResearchTopic: mocks.fetchResearchTopic,
}));

describe('AssistantPage', () => {
  const originalElementScrollTo = HTMLElement.prototype.scrollTo;
  const originalVisualViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');

  beforeEach(() => {
    HTMLElement.prototype.scrollTo = vi.fn();
    mocks.endChatSession.mockResolvedValue({ success: true });
    mocks.listChatSessions.mockResolvedValue({ items: [] });
    mocks.listResearchTopics.mockResolvedValue({ items: [] });
    mocks.getChatMessages.mockImplementation(async (sessionId: string) => ({
      session: { id: sessionId, title: '会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    }));
  });

  afterEach(() => {
    cleanup();
    cancelMobileViewportRestore();
    document.documentElement.style.removeProperty('--app-viewport-height');
    document.documentElement.style.removeProperty('--app-viewport-offset-top');
    if (originalVisualViewport) {
      Object.defineProperty(window, 'visualViewport', originalVisualViewport);
    } else {
      Reflect.deleteProperty(window, 'visualViewport');
    }
    sessionStorage.clear();
    HTMLElement.prototype.scrollTo = originalElementScrollTo;
    vi.clearAllMocks();
  });

  it('discards a persisted topic snapshot before rendering the general assistant', async () => {
    sessionStorage.setItem('investmentAssistantResumeSessionId', 'topic-session');
    sessionStorage.setItem('investmentAssistantSnapshot', JSON.stringify({
      sessionId: 'topic-session',
      messages: [{
        id: 'topic-answer',
        role: 'assistant',
        content: '旧的专题研究内容',
        topicAnalysisMode: 'multi_role',
      }],
      input: '',
      deepThink: false,
      selectedSkill: null,
      scopeSelection: {
        mode: 'notes',
        noteIds: [],
        noteTitles: [],
        tags: [],
        datePreset: 'any',
        sourceTypes: ['user', 'imported'],
      },
      lastQuestion: null,
      sending: false,
    }));
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createChatSession.mockResolvedValue({
      id: 'general-session', title: '投资助手对话', topicId: null, pinned: false, createdAt: '', updatedAt: '',
    });

    render(
      <MemoryRouter initialEntries={['/assistant']}>
        <AssistantPage />
      </MemoryRouter>,
    );

    expect(screen.queryByText('旧的专题研究内容')).not.toBeInTheDocument();
    expect(sessionStorage.getItem('investmentAssistantSnapshot')).not.toContain('旧的专题研究内容');
    expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).not.toBe('topic-session');
    await waitFor(() => expect(mocks.createChatSession).toHaveBeenCalledWith('投资助手对话'));
  });

  it('returns from full screen without clearing the current session and messages', async () => {
    sessionStorage.setItem('investmentAssistantResumeSessionId', 'session-full');
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-full', title: '全屏会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [{
        id: 'assistant-full',
        sessionId: 'session-full',
        role: 'assistant',
        content: '全屏关闭后仍然保留的回答',
        metadata: {},
        createdAt: '',
      }],
    });

    render(
      <MemoryRouter initialEntries={['/notes', '/assistant']} initialIndex={1}>
        <Routes>
          <Route path="/notes" element={<div>笔记页面</div>} />
          <Route path="/assistant" element={<AssistantPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('全屏关闭后仍然保留的回答')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '返回' }));

    expect(await screen.findByText('笔记页面')).toBeInTheDocument();
    expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('session-full');
    await waitFor(() => {
      expect(JSON.parse(sessionStorage.getItem('investmentAssistantSnapshot') ?? '{}')).toMatchObject({
        sessionId: 'session-full',
        messages: [expect.objectContaining({ content: '全屏关闭后仍然保留的回答' })],
      });
    });
  });

  it('switches topic mode in place and preserves the full-screen general assistant state', async () => {
    const user = userEvent.setup();
    const topic = {
      id: 'topic-fullscreen',
      name: '全屏专题研究',
      tags: ['全屏'],
      createdAt: '',
      updatedAt: '',
    };
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.listResearchTopics.mockResolvedValue({ items: [topic] });
    mocks.fetchResearchTopic.mockResolvedValue(topic);
    mocks.createChatSession.mockResolvedValue({
      id: 'general-fullscreen-session', title: '投资助手对话', pinned: false, createdAt: '', updatedAt: '',
    });

    function LocationProbe() {
      const location = useLocation();
      return <div data-testid="assistant-location">{location.pathname}{location.search}</div>;
    }

    render(
      <MemoryRouter initialEntries={['/assistant']}>
        <LocationProbe />
        <AssistantPage />
      </MemoryRouter>,
    );

    const input = await screen.findByPlaceholderText('投资问题尽管问我');
    await user.type(input, '保留这段未发送的问题');
    await user.click(screen.getByRole('button', { name: '专题研究' }));
    await user.click(await screen.findByRole('option', { name: /全屏专题研究/ }));

    const topicSheet = await screen.findByRole('region', { name: '全屏专题研究专题问答' });
    expect(topicSheet).toHaveClass('is-fullscreen');
    expect(screen.getByTestId('assistant-location')).toHaveTextContent('/assistant');

    await user.click(screen.getByRole('button', { name: '关闭专题研究全屏专题研究' }));
    expect(screen.getByTestId('assistant-location')).toHaveTextContent('/assistant');
    expect(await screen.findByDisplayValue('保留这段未发送的问题')).toBeInTheDocument();
  });

  it('keeps the full-page stream alive while hidden and resumes it when reopened', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    let streamSignal: AbortSignal | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-full-stream', title: '全屏流式会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      streamSignal = signal;
      return new Promise<void>(() => undefined);
    });
    sessionStorage.setItem('investmentAssistantResumeSessionId', 'session-full-stream');

    function PersistentAssistantHarness() {
      const location = useLocation();
      return (
        <>
          <Routes>
            <Route path="/notes" element={<Link to="/assistant">重新打开全屏投资助手</Link>} />
            <Route path="/assistant" element={null} />
          </Routes>
          <AssistantPage active={location.pathname === '/assistant'} />
        </>
      );
    }

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/notes', '/assistant']} initialIndex={1}>
        <PersistentAssistantHarness />
      </MemoryRouter>,
    );

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '全屏关闭后继续生成');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(mocks.streamChatMessage).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: '返回' }));
    expect(await screen.findByRole('link', { name: '重新打开全屏投资助手' })).toBeInTheDocument();
    expect(streamSignal?.aborted).toBe(false);

    act(() => {
      emitStreamEvent?.({ event: 'delta', data: { delta: '全屏隐藏期间仍在输出', contentType: 'text' } });
    });

    await user.click(screen.getByRole('link', { name: '重新打开全屏投资助手' }));
    expect(await screen.findByText('全屏隐藏期间仍在输出')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '投资助手回复中，暂不可发送' })).toBeDisabled();
    expect(streamSignal?.aborted).toBe(false);
  });

  it('continues a half-sheet stream after expanding to the full assistant page', async () => {
    let emitStreamEvent: ((event: { event: string; data: Record<string, unknown> }) => void) | undefined;
    let resolveStream: (() => void) | undefined;
    let streamSignal: AbortSignal | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-sheet-stream', title: '半屏流式会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [],
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, onEvent: typeof emitStreamEvent, signal: AbortSignal) => {
      emitStreamEvent = onEvent;
      streamSignal = signal;
      return new Promise<void>((resolve) => {
        resolveStream = resolve;
      });
    });
    sessionStorage.setItem('investmentAssistantResumeSessionId', 'session-sheet-stream');

    function StreamingExpansionHarness() {
      const location = useLocation();
      const [sheetOpen, setSheetOpen] = useState(true);
      return (
        <>
          <InvestmentAssistantSheet
            open={sheetOpen && location.pathname === '/notes'}
            onClose={() => setSheetOpen(false)}
            resumeSessionId="session-sheet-stream"
          />
          <AssistantPage active={location.pathname === '/assistant'} />
        </>
      );
    }

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/notes']}>
        <StreamingExpansionHarness />
      </MemoryRouter>,
    );

    await user.type(screen.getByPlaceholderText('投资问题尽管问我'), '流式回答时展开全屏');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(mocks.streamChatMessage).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: '打开完整助手页面' }));
    expect(streamSignal?.aborted).toBe(false);

    act(() => {
      emitStreamEvent?.({ event: 'delta', data: { delta: '切换全屏后继续输出', contentType: 'text' } });
    });

    expect(await screen.findByText('切换全屏后继续输出')).toBeInTheDocument();
    expect(streamSignal?.aborted).toBe(false);

    act(() => {
      emitStreamEvent?.({
        event: 'done',
        data: {
          message: {
            id: 'assistant-finished',
            sessionId: 'session-sheet-stream',
            role: 'assistant',
            content: '切换全屏后继续输出',
            metadata: {},
            createdAt: '',
          },
        },
      });
      resolveStream?.();
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '发送问题' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: '投资助手回复中，暂不可发送' })).not.toBeInTheDocument();
    expect(screen.queryByText('生成回答中')).not.toBeInTheDocument();
  });

  it('aborts the running reply before creating a new conversation', async () => {
    let streamSignal: AbortSignal | undefined;
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createChatSession.mockResolvedValue({
      id: 'session-new', title: '新的会话', pinned: false, createdAt: '', updatedAt: '',
    });
    mocks.streamChatMessage.mockImplementation((_input: unknown, _onEvent: unknown, signal: AbortSignal) => {
      streamSignal = signal;
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/assistant']}>
        <AssistantPage />
      </MemoryRouter>,
    );

    await user.type(await screen.findByPlaceholderText('投资问题尽管问我'), '终止当前回答');
    await user.click(screen.getByRole('button', { name: '发送问题' }));
    await waitFor(() => expect(mocks.streamChatMessage).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: '新建会话' }));

    expect(streamSignal?.aborted).toBe(true);
    await waitFor(() => expect(mocks.createChatSession).toHaveBeenCalledTimes(2));
    expect(mocks.createChatSession).toHaveBeenNthCalledWith(2, '投资助手对话');
    expect(mocks.endChatSession).not.toHaveBeenCalled();
    expect(screen.getByText('Hi，我是您的投资助手。')).toBeInTheDocument();
    expect(screen.queryByText('终止当前回答')).not.toBeInTheDocument();
  });

  it('keeps the current conversation visible until atomic new-session creation succeeds', async () => {
    let resolveCreation: ((session: {
      id: string;
      title: string;
      pinned: boolean;
      createdAt: string;
      updatedAt: string;
    }) => void) | undefined;
    sessionStorage.setItem('investmentAssistantResumeSessionId', 'session-current');
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockImplementation(async (sessionId: string) => ({
      session: { id: sessionId, title: '会话', pinned: false, createdAt: '', updatedAt: '' },
      items: sessionId === 'session-current' ? [{
        id: 'assistant-current',
        sessionId,
        role: 'assistant' as const,
        content: '切换成功前必须保留的当前回答',
        metadata: {},
        createdAt: '',
      }] : [],
    }));
    mocks.createChatSession.mockImplementation(() => new Promise((resolve) => {
      resolveCreation = resolve;
    }));

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/assistant']}>
        <AssistantPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('切换成功前必须保留的当前回答')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '新建会话' }));

    expect(screen.getByText('切换成功前必须保留的当前回答')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建会话' })).toBeDisabled();
    expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('session-current');

    act(() => {
      resolveCreation?.({
        id: 'session-replacement',
        title: '投资助手对话',
        pinned: false,
        createdAt: '',
        updatedAt: '',
      });
    });

    expect(await screen.findByText('Hi，我是您的投资助手。')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('切换成功前必须保留的当前回答')).not.toBeInTheDocument();
      expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('session-replacement');
    });
  });

  it('preserves the current conversation when atomic new-session creation fails', async () => {
    sessionStorage.setItem('investmentAssistantResumeSessionId', 'session-current');
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-current', title: '当前会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [{
        id: 'assistant-current',
        sessionId: 'session-current',
        role: 'assistant',
        content: '新建失败后仍需保留的回答',
        metadata: {},
        createdAt: '',
      }],
    });
    mocks.createChatSession.mockRejectedValue(new Error('网络暂时不可用'));

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/assistant']}>
        <AssistantPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('新建失败后仍需保留的回答')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '新建会话' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('网络暂时不可用');
    expect(screen.getByText('新建失败后仍需保留的回答')).toBeInTheDocument();
    expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('session-current');
  });

  it('loads a selected historical conversation in StrictMode', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createChatSession.mockResolvedValue({
      id: 'session-current', title: '当前会话', pinned: false, createdAt: '', updatedAt: '',
    });
    mocks.listChatSessions.mockResolvedValue({
      total: 1,
      items: [{
        id: 'session-history',
        title: '历史会话',
        pinned: false,
        messageCount: 1,
        lastMessage: '历史回答内容',
        createdAt: '2026-07-16T00:00:00.000Z',
        updatedAt: '2026-07-16T00:00:00.000Z',
      }],
    });
    mocks.getChatMessages.mockResolvedValue({
      session: { id: 'session-history', title: '历史会话', pinned: false, createdAt: '', updatedAt: '' },
      items: [{
        id: 'assistant-history',
        sessionId: 'session-history',
        role: 'assistant',
        content: '历史回答内容',
        metadata: {},
        createdAt: '',
      }],
    });

    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/assistant']}>
          <Routes>
            <Route path="/assistant" element={<AssistantPage />} />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '打开历史会话' }));
    fireEvent.click(await screen.findByRole('button', { name: '历史会话历史回答内容' }));

    await waitFor(() => expect(mocks.getChatMessages).toHaveBeenCalledWith('session-history'));
    expect(await screen.findByText('历史回答内容')).toBeInTheDocument();
  });

  it('shows topic tags in the combined history and restores a topic session in topic mode', async () => {
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.fetchResearchTopic.mockResolvedValue({
      id: 'topic-maotai',
      name: '茅台投资价值与市场环境分析',
      tags: ['白酒'],
      createdAt: '',
      updatedAt: '',
    });
    mocks.listChatSessions.mockResolvedValue({
      items: [{
        id: 'topic-session',
        title: '贵州茅台估值与竞争格局',
        topicId: 'topic-maotai',
        topicName: '茅台投资价值与市场环境分析',
        pinned: false,
        messageCount: 2,
        lastMessage: '### 角色共识\n三个成功角色（**估值分析师**、[行业分析师](https://example.com)）[1]',
        lastMessageAt: '2026-08-04T10:00:00+08:00',
        createdAt: '2026-08-04T09:00:00+08:00',
        updatedAt: '2026-08-04T10:00:00+08:00',
        endedAt: '2026-08-04T10:00:00+08:00',
      }],
    });

    render(
      <MemoryRouter initialEntries={['/assistant']}>
        <AssistantPage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '打开历史会话' }));
    const topicTag = await screen.findByText('茅台投资价值与市场环境分析', {
      selector: '.assistant-history-topic-tag',
    });
    expect(topicTag).toBeInTheDocument();
    expect(screen.getByText('角色共识 三个成功角色（估值分析师、行业分析师）')).toHaveClass(
      'assistant-history-item-description',
    );
    expect(screen.queryByText(/###/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('贵州茅台估值与竞争格局').closest('button')!);

    expect(await screen.findByText('茅台投资价值与市场环境分析', {
      selector: '.research-topic-sheet-name',
    })).toBeInTheDocument();
    expect(sessionStorage.getItem('researchTopicChatState:topic-maotai')).toContain('topic-session');
  });

  it('does not end or resummarize when switching between two ended historical sessions', async () => {
    sessionStorage.setItem('investmentAssistantResumeSessionId', 'session-ended-a');
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.listChatSessions.mockResolvedValue({
      items: [{
        id: 'session-ended-a',
        title: '已结束会话 A',
        pinned: false,
        messageCount: 2,
        lastMessage: 'A 的历史回答',
        lastMessageAt: '2026-07-28T10:00:00+08:00',
        createdAt: '2026-07-28T09:00:00+08:00',
        updatedAt: '2026-07-28T10:00:00+08:00',
        endedAt: '2026-07-28T10:00:00+08:00',
      }, {
        id: 'session-ended-b',
        title: '已结束会话 B',
        pinned: false,
        messageCount: 2,
        lastMessage: 'B 的历史回答',
        lastMessageAt: '2026-07-27T10:00:00+08:00',
        createdAt: '2026-07-27T09:00:00+08:00',
        updatedAt: '2026-07-27T10:00:00+08:00',
        endedAt: '2026-07-27T10:00:00+08:00',
      }],
    });
    mocks.getChatMessages.mockImplementation(async (sessionId: string) => ({
      session: {
        id: sessionId,
        title: sessionId === 'session-ended-a' ? '已结束会话 A' : '已结束会话 B',
        pinned: false,
        createdAt: '',
        updatedAt: '',
        endedAt: '2026-07-28T10:00:00+08:00',
      },
      items: [{
        id: `assistant-${sessionId}`,
        sessionId,
        role: 'assistant' as const,
        content: sessionId === 'session-ended-a' ? 'A 的历史回答' : 'B 的历史回答',
        metadata: {},
        createdAt: '',
      }],
    }));

    render(
      <MemoryRouter initialEntries={['/assistant']}>
        <AssistantPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('A 的历史回答')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '打开历史会话' }));
    fireEvent.click(await screen.findByRole('button', { name: '已结束会话 BB 的历史回答' }));

    expect(await screen.findByText('B 的历史回答')).toBeInTheDocument();
    expect(mocks.endChatSession).not.toHaveBeenCalled();
  });

  it('restores the Safari viewport when the rename dialog keyboard is dismissed', async () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 800,
      offsetTop: 0,
    });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });
    mocks.fetchSkills.mockResolvedValue({ total: 0, items: [] });
    mocks.createChatSession.mockResolvedValue({
      id: 'session-new', title: '新的会话', pinned: false, createdAt: '', updatedAt: '',
    });
    mocks.listChatSessions.mockResolvedValue({
      total: 1,
      items: [{
        id: 'session-history',
        title: '待重命名会话',
        pinned: false,
        messageCount: 1,
        lastMessage: '上一条消息',
        createdAt: '2026-07-16T00:00:00.000Z',
        updatedAt: '2026-07-16T00:00:00.000Z',
      }],
    });

    render(
      <MemoryRouter initialEntries={['/assistant']}>
        <Routes>
          <Route path="/assistant" element={<AssistantPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '打开历史会话' }));
    await screen.findByText('待重命名会话');
    fireEvent.click(screen.getByRole('button', { name: '会话更多操作' }));
    fireEvent.click(screen.getByRole('button', { name: '重命名' }));

    const renameInput = document.querySelector<HTMLInputElement>('.assistant-rename-dialog input');
    expect(renameInput).not.toBeNull();
    await waitFor(() => expect(renameInput).toHaveFocus());

    viewport.height = 420;
    viewport.offsetTop = 160;
    document.documentElement.style.setProperty('--app-viewport-height', '420px');
    document.documentElement.style.setProperty('--app-viewport-offset-top', '160px');
    act(() => renameInput!.blur());

    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('800px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('0px');
    });
  });
});
