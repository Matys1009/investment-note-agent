import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { NotesPage } from '@/pages/NotesPage';
import { cancelMobileViewportRestore } from '@/utils/mobile-viewport';
import { renderWithRouter, mockFetchResponse } from '../test-utils';
import { useLocation } from 'react-router-dom';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.search}</div>;
}

describe('NotesPage', () => {
  const originalElementScrollTo = HTMLElement.prototype.scrollTo;
  const originalWindowScrollTo = window.scrollTo;
  const originalVisualViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');

  beforeEach(() => {
    HTMLElement.prototype.scrollTo = vi.fn();
    window.scrollTo = vi.fn();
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
    HTMLElement.prototype.scrollTo = originalElementScrollTo;
    window.scrollTo = originalWindowScrollTo;
    vi.restoreAllMocks();
  });

  it('shows total count and entry buttons', async () => {
    mockFetchResponse({
      total: 2,
      items: [
        {
          id: '1',
          noteType: 'text',
          sourceType: 'user',
          sourceName: null,
          status: 'active',
          title: 'Note 1',
          tags: [],
          contentMarkdown: 'content',
          audioPath: null,
          transcript: null,
          publishedAt: null,
          createdAt: '2026-07-01',
          updatedAt: '2026-07-01',
          summary: 'summary',
          audioLength: null,
        },
        {
          id: '2',
          noteType: 'voice',
          sourceType: 'user',
          sourceName: null,
          status: 'active',
          title: 'Note 2',
          tags: [],
          contentMarkdown: '',
          audioPath: '/audio/2.wav',
          transcript: 'transcript',
          publishedAt: null,
          createdAt: '2026-07-02',
          updatedAt: '2026-07-02',
          summary: 'voice summary',
          audioLength: '00:12',
        },
      ],
    });

    renderWithRouter(<NotesPage />, { route: '/notes' });

    await waitFor(() => {
      expect(screen.getByText('笔记总数')).toBeInTheDocument();
    });
    expect(screen.getByText('笔记总数').previousElementSibling).toHaveTextContent('2');
    expect(screen.getByRole('button', { name: '专题研究：2' })).toBeInTheDocument();

    expect(screen.getByLabelText('文字')).toBeInTheDocument();
    const recordButton = screen.getByLabelText('录音');
    const assistantButton = screen.getByLabelText('投资助手');
    expect(recordButton).toBeInTheDocument();
    expect(assistantButton).toBeInTheDocument();
    expect(screen.queryByLabelText('系统管理')).not.toBeInTheDocument();

    fireEvent.click(assistantButton);
    expect(recordButton.closest('nav')).toHaveAttribute('inert');
    expect(screen.queryByRole('region', { name: '选择投资助手入口' })).not.toBeInTheDocument();
    expect(screen.getByText('Hi，我是您的投资助手。')).toBeInTheDocument();
    expect(document.querySelector('.investment-assistant-sheet')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(sessionStorage.getItem('investmentAssistantLastAssistantMode')).toBe(JSON.stringify({ mode: 'general' }));
    fireEvent.click(screen.getByLabelText('投资助手'));
    expect(screen.getByText('Hi，我是您的投资助手。')).toBeInTheDocument();
  });

  it('opens the last topic directly and switches topics from the notes title dropdown', async () => {
    const topic = {
      id: 'topic-1',
      name: '创新药出海研究',
      tags: ['创新药', '公司研究'],
      createdAt: '2026-08-01',
      updatedAt: '2026-08-02',
    };
    const secondTopic = {
      id: 'topic-2',
      name: '半导体设备研究',
      tags: ['半导体', '设备'],
      createdAt: '2026-08-01',
      updatedAt: '2026-08-02',
    };
    const topicNote = {
      id: 'topic-note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '创新药出海：从授权交易看产业趋势',
      tags: ['创新药', '出海'],
      contentMarkdown: '专题笔记正文',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-08-03',
      updatedAt: '2026-08-03',
      summary: '专题笔记正文',
      audioLength: null,
    };
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.includes('/topic-research/topic-1/notes')
        ? { total: 1, items: [topicNote] }
        : url.includes('/topic-research/topic-2/notes')
          ? { total: 0, items: [] }
        : /\/topic-research\/topic-1$/.test(url)
          ? topic
          : /\/topic-research\/topic-2$/.test(url)
            ? secondTopic
          : /\/topic-research$/.test(url)
            ? { items: [topic, secondTopic] }
            : { total: 12, voiceTotal: 2, textTotal: 10, items: [] };
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(body),
        text: () => Promise.resolve(JSON.stringify(body)),
      } as Response);
    });

    renderWithRouter(<><NotesPage /><LocationProbe /></>, { route: '/notes' });

    sessionStorage.setItem('lastResearchTopicAssistantTopicId', 'topic-1');
    fireEvent.click(await screen.findByRole('button', { name: '专题研究：2' }));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/notes?topicId=topic-1'));
    expect(await screen.findByText(/创新药出海研究的笔记列表/)).toBeInTheDocument();
    expect(screen.getByText('笔记总数').previousElementSibling).toHaveTextContent('12');
    expect(screen.getByRole('button', { name: '专题研究：2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region', { name: '投资专题' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '搜索专题“创新药出海研究”下的笔记' }))
      .toHaveAttribute('href', '/notes/search?topicId=topic-1');
    expect(screen.getByRole('button', { name: '打开概览菜单' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '返回全部笔记' })).not.toBeInTheDocument();
    const assistantButton = screen.getByRole('button', { name: '投资助手' });
    expect(assistantButton).toHaveTextContent('投资助手');
    expect(screen.getByRole('link', { name: /创新药出海：从授权交易看产业趋势/ }))
      .toHaveAttribute('href', '/notes/topic-note-1?from=topic&topicId=topic-1');

    fireEvent.click(screen.getByRole('button', { name: '切换笔记专题：创新药出海研究' }));
    const dropdown = screen.getByRole('menu', { name: '切换专题' });
    expect(within(dropdown).getByRole('button', { name: '专题操作：半导体设备研究' }))
      .toBeInTheDocument();
    fireEvent.click(within(dropdown).getByRole('menuitem', { name: '切换专题：半导体设备研究' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/notes?topicId=topic-2'));

    fireEvent.click(screen.getByRole('button', { name: /笔记总数/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/notes'));
    fireEvent.click(screen.getByRole('button', { name: '专题研究：2' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/notes?topicId=topic-2'));

    fireEvent.click(screen.getByRole('button', { name: '投资助手' }));
    const generalAssistantSheet = document.querySelector('.investment-assistant-overlay:not(.research-topic-sheet-overlay) .investment-assistant-sheet') as HTMLElement;
    expect(within(generalAssistantSheet).getByText('Hi，我是您的投资助手。')).toBeInTheDocument();
    fireEvent.change(within(generalAssistantSheet).getByPlaceholderText('投资问题尽管问我'), {
      target: { value: '保留半屏投资助手输入状态' },
    });
    vi.mocked(window.scrollTo).mockClear();
    fireEvent.click(within(generalAssistantSheet).getByRole('button', { name: '专题研究' }));
    fireEvent.click(await screen.findByRole('option', { name: /半导体设备研究/ }));
    const assistantSheet = await screen.findByRole('region', { name: '半导体设备研究专题问答' });
    expect(assistantSheet).not.toHaveClass('is-fullscreen');
    expect(assistantSheet).toHaveClass('is-embedded');
    expect(generalAssistantSheet).toContainElement(assistantSheet);
    expect(assistantSheet.closest('.research-topic-sheet-overlay')).toHaveClass('is-embedded');
    expect(window.scrollTo).not.toHaveBeenCalled();
    fireEvent.click(within(assistantSheet).getByRole('button', { name: '关闭专题研究半导体设备研究' }));
    expect(within(generalAssistantSheet).getByDisplayValue('保留半屏投资助手输入状态')).toBeInTheDocument();

    fireEvent.click(within(generalAssistantSheet).getByRole('button', { name: '专题研究' }));
    fireEvent.click(await screen.findByRole('option', { name: /半导体设备研究/ }));
    await screen.findByRole('region', { name: '半导体设备研究专题问答' });
    const expandTopicAssistant = within(assistantSheet).getByRole('button', { name: '扩展到全屏' });
    fireEvent.click(expandTopicAssistant);
    expect(generalAssistantSheet).toHaveClass('is-fullscreen');
    expect(assistantSheet).toHaveClass('is-fullscreen');
    expect(screen.getByTestId('location')).toHaveTextContent('/notes?topicId=topic-2');
    expect(screen.queryByRole('button', { name: '扩展到全屏' })).not.toBeInTheDocument();

    fireEvent.click(within(assistantSheet).getByRole('button', { name: '关闭' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/notes?topicId=topic-2');
    expect(sessionStorage.getItem('investmentAssistantLastAssistantMode')).toBe(JSON.stringify({
      mode: 'topic',
      topicId: 'topic-2',
    }));

    fireEvent.click(screen.getByRole('button', { name: '投资助手' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/notes?topicId=topic-2');
    const restoredTopicSheet = await screen.findByRole('region', { name: '半导体设备研究专题问答' });
    expect(restoredTopicSheet).not.toHaveClass('is-fullscreen');
    expect(within(restoredTopicSheet).getByText('Hi，我是您的专题研究助手。')).toBeInTheDocument();
    expect(screen.queryByText('Hi，我是您的投资助手。')).not.toBeInTheDocument();

    fireEvent.click(within(restoredTopicSheet).getByRole('button', { name: '关闭专题研究半导体设备研究' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/notes?topicId=topic-2'));
    expect(await screen.findByText('Hi，我是您的投资助手。')).toBeInTheDocument();
    expect(sessionStorage.getItem('investmentAssistantLastAssistantMode')).toBe(JSON.stringify({ mode: 'general' }));
  });

  it('expands a routed topic assistant in place without replacing its sheet', async () => {
    const topic = {
      id: 'topic-1',
      name: '半导体设备研究',
      tags: ['半导体', '设备'],
      createdAt: '2026-08-01',
      updatedAt: '2026-08-02',
    };
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = url.endsWith('/skills')
        ? { total: 0, items: [] }
        : url.includes('/chat/sessions') && init?.method === 'POST'
          ? {
              id: 'topic-session-1',
              title: '投资专题对话',
              topicId: topic.id,
              pinned: false,
              createdAt: '2026-08-04',
              updatedAt: '2026-08-04',
            }
          : url.includes('/chat/sessions')
            ? { items: [] }
            : url.includes(`/topic-research/${topic.id}/notes`)
              ? { total: 0, items: [] }
              : url.endsWith(`/topic-research/${topic.id}`)
                ? topic
                : url.endsWith('/topic-research')
                  ? { items: [topic] }
                  : { total: 0, voiceTotal: 0, textTotal: 0, items: [] };
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(body),
        text: () => Promise.resolve(JSON.stringify(body)),
      } as Response);
    });

    renderWithRouter(<><NotesPage /><LocationProbe /></>, {
      route: `/notes?topicId=${topic.id}&assistant=1`,
    });

    const sheet = await screen.findByRole('region', { name: `${topic.name}专题问答` });
    const expandButton = within(sheet).getByRole('button', { name: '扩展到全屏' });
    fireEvent.click(expandButton);

    await waitFor(() => expect(screen.getByTestId('location'))
      .toHaveTextContent(`/notes?topicId=${topic.id}&assistant=1&fullscreen=1`));
    expect(await screen.findByRole('region', { name: `${topic.name}专题问答` })).toBe(sheet);
    expect(sheet).toHaveClass('is-fullscreen');
    expect(within(sheet).queryByRole('button', { name: '扩展到全屏' })).not.toBeInTheDocument();
  });

  it('shows an empty notes dropdown and creates a topic in a centered dialog', async () => {
    const createdTopic = {
      id: 'topic-created',
      name: 'AI算力研究',
      tags: ['AI算力'],
      createdAt: '2026-08-03',
      updatedAt: '2026-08-03',
    };
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = url.endsWith('/topic-research/tags')
        ? { total: 1, items: [{ id: 'tag-ai', name: 'AI算力', noteCount: 8 }] }
        : url.endsWith('/topic-research') && init?.method === 'POST'
          ? createdTopic
          : url.endsWith('/topic-research')
            ? { items: [] }
            : url.includes('/topic-research/topic-created/notes')
              ? { total: 0, items: [] }
              : url.endsWith('/topic-research/topic-created')
                ? createdTopic
                : { total: 0, voiceTotal: 0, textTotal: 0, items: [] };
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(body),
        text: () => Promise.resolve(JSON.stringify(body)),
      } as Response);
    });

    renderWithRouter(<><NotesPage /><LocationProbe /></>, { route: '/notes' });

    const topicCard = await screen.findByRole('button', { name: '专题研究：0' });
    fireEvent.click(topicCard);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/notes?view=topics'));
    expect(topicCard).toHaveAttribute('aria-pressed', 'true');

    const emptyTitle = await screen.findByRole('button', { name: '切换笔记专题：笔记列表' });
    expect(emptyTitle).toHaveTextContent('笔记列表');
    expect(emptyTitle).toHaveTextContent('(0)');
    fireEvent.click(emptyTitle);
    const topicDropdown = screen.getByRole('menu', { name: '切换专题' });
    fireEvent.click(within(topicDropdown).getByRole('menuitem', { name: /新建专题/ }));

    const createDialog = await screen.findByRole('dialog', { name: '新建专题' });
    expect(createDialog).toHaveClass('research-topic-dialog');
    expect(screen.queryByRole('region', { name: '投资专题' })).not.toBeInTheDocument();
    fireEvent.change(within(createDialog).getByPlaceholderText('例如：AI 算力投资研究'), {
      target: { value: 'AI算力研究' },
    });
    fireEvent.change(within(createDialog).getByPlaceholderText('搜索已有标签'), {
      target: { value: 'AI算力' },
    });
    fireEvent.click(await within(createDialog).findByRole('button', { name: /AI算力.*8.*篇笔记/ }));
    fireEvent.click(within(createDialog).getByRole('button', { name: '创建并进入' }));

    await waitFor(() => expect(screen.getByTestId('location'))
      .toHaveTextContent('/notes?topicId=topic-created'));
    expect(await screen.findByText(/AI算力研究的笔记列表/)).toBeInTheDocument();
  });

  it('edits and deletes a topic from the vertical action menu', async () => {
    const topic = {
      id: 'topic-1',
      name: '半导体研究',
      tags: ['半导体'],
      createdAt: '2026-08-01',
      updatedAt: '2026-08-02',
    };
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = url.endsWith('/topic-research/tags')
        ? { total: 1, items: [{ id: 'tag-chip', name: '半导体', noteCount: 6 }] }
        : url.endsWith('/topic-research/topic-1') && init?.method === 'PUT'
          ? { ...topic, name: '半导体设备研究' }
          : url.endsWith('/topic-research/topic-1') && init?.method === 'DELETE'
            ? { success: true }
            : url.endsWith('/topic-research')
              ? { items: [topic] }
              : { total: 0, voiceTotal: 0, textTotal: 0, items: [] };
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(body),
        text: () => Promise.resolve(JSON.stringify(body)),
      } as Response);
    });

    renderWithRouter(<NotesPage />, { route: '/notes' });

    fireEvent.click(await screen.findByRole('button', { name: '切换笔记专题：笔记列表' }));
    fireEvent.click(screen.getByRole('button', { name: '专题操作：半导体研究' }));
    const actions = screen.getByRole('menu', { name: '半导体研究的操作' });
    fireEvent.click(within(actions).getByRole('menuitem', { name: '编辑专题' }));

    const editDialog = await screen.findByRole('dialog', { name: '编辑专题' });
    const nameInput = within(editDialog).getByDisplayValue('半导体研究');
    fireEvent.change(nameInput, { target: { value: '半导体设备研究' } });
    fireEvent.click(within(editDialog).getByRole('button', { name: '保存' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑专题' })).not.toBeInTheDocument());
    expect(screen.getByRole('menuitem', { name: '切换专题：半导体设备研究' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '专题操作：半导体设备研究' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '删除专题' }));
    expect(screen.getByText(/确定要删除专题/)).toHaveTextContent('半导体设备研究');
    fireEvent.click(screen.getByRole('button', { name: '删除' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '专题研究：0' })).toBeInTheDocument());
    expect(screen.queryByText('半导体设备研究')).not.toBeInTheDocument();
  });

  it('restores the InvestmentAssistant half sheet without replaying its entrance animation', async () => {
    sessionStorage.setItem('investmentAssistantReturnToChat', '1');
    mockFetchResponse({ total: 0, voiceTotal: 0, textTotal: 0, items: [] });

    renderWithRouter(<NotesPage />, { route: '/notes' });

    expect(await screen.findByText('Hi，我是您的投资助手。')).toBeInTheDocument();
    expect(document.querySelector('.investment-assistant-sheet')).toHaveClass('is-flow-transition');
    await waitFor(() => expect(sessionStorage.getItem('investmentAssistantReturnToChat')).toBeNull());
  });

  it('opens the overview drawer from the menu button and closes it from the right backdrop', async () => {
    const beijingParts = Object.fromEntries(new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date()).map((part) => [part.type, part.value]));
    const activityMonth = `${beijingParts.year}-${String(beijingParts.month).padStart(2, '0')}`;
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.includes('/notes/activity')
        ? {
            total: 4,
            days: [
              { date: `${activityMonth}-01`, count: 2 },
              { date: `${activityMonth}-02`, count: 1 },
              { date: `${activityMonth}-04`, count: 1 },
            ],
          }
        : { total: 4, voiceTotal: 1, textTotal: 3, items: [] };
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(body),
        text: () => Promise.resolve(JSON.stringify(body)),
      } as Response);
    });

    renderWithRouter(<NotesPage />, { route: '/notes' });

    expect(screen.queryByLabelText('返回')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '打开概览菜单' }));

    const drawer = screen.getByRole('dialog', { name: '笔记概览' });
    expect(drawer).toBeInTheDocument();
    expect(drawer.querySelector('.notes-overview-avatar')).toHaveAttribute(
      'src',
      expect.stringContaining('investment-assistant-avatar'),
    );
    expect(within(drawer).getByText('投资助手')).toBeInTheDocument();
    expect(drawer.querySelector('.notes-overview-profile svg')).not.toBeInTheDocument();
    expect(within(drawer).getByText('日历')).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: /日历/ })).toHaveAttribute('href', '/calendar');
    expect(within(drawer).getByText('记忆')).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: /记忆/ })).toHaveAttribute('href', '/notes/memory');
    expect(within(drawer).getByText('用户足迹')).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: /用户足迹/ })).toHaveAttribute('href', '/notes/timeline');
    expect(document.querySelector('.notes-header')).toHaveAttribute('inert');
    expect(document.body.style.position).toBe('fixed');

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/notes/activity'),
        expect.any(Object),
      );
      expect(within(drawer).getByText('累计天数').previousElementSibling).toHaveTextContent('3');
    });
    expect(within(drawer).getByTitle(`${activityMonth}-01：2 次活跃`)).toHaveClass('level-1');
    expect(within(drawer).getByTitle(`${activityMonth}-01：2 次活跃`)).toHaveAttribute(
      'href',
      `/calendar?date=${activityMonth}-01`,
    );
    expect(drawer.querySelectorAll('.notes-activity-cell')).toHaveLength(112);

    fireEvent.click(screen.getByRole('button', { name: '关闭概览菜单' }));
    expect(screen.queryByRole('dialog', { name: '笔记概览' })).not.toBeInTheDocument();
    expect(document.body.style.position).toBe('');
  });

  it('opens the same note actions from a list card and deletes the selected note', async () => {
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = url.includes('/topic-research')
        ? { items: [] }
        : init?.method === 'DELETE'
          ? { success: true }
          : {
          total: 1,
          voiceTotal: 0,
          textTotal: 1,
          items: [{
            id: 'note-1',
            noteType: 'text',
            sourceType: 'user',
            sourceName: null,
            status: 'active',
            title: '待操作笔记',
            tags: [],
            contentMarkdown: '笔记正文',
            audioPath: null,
            transcript: null,
            publishedAt: null,
            createdAt: '2026-07-01',
            updatedAt: '2026-07-01',
            summary: '笔记正文',
            audioLength: null,
          }],
        };
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(body),
        text: () => Promise.resolve(JSON.stringify(body)),
      } as Response);
    });

    renderWithRouter(<NotesPage />, { route: '/notes' });

    fireEvent.click(await screen.findByRole('button', { name: '更多操作：待操作笔记' }));

    expect(screen.getByRole('menu', { name: '待操作笔记的操作' })).toHaveClass('note-list-action-popover');
    expect(document.querySelector('.note-action-sheet-overlay')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '编辑笔记' })).toHaveAttribute('href', '/notes/note-1/edit');
    expect(screen.getByRole('button', { name: '复制笔记' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    expect(screen.getByText(/确定要删除笔记/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '删除' }));

    await waitFor(() => expect(screen.queryByText('待操作笔记')).not.toBeInTheDocument());
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/notes/note-1'),
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('requests server-side sorting again when the direction changes', async () => {
    mockFetchResponse({ total: 0, voiceTotal: 0, textTotal: 0, items: [] });

    renderWithRouter(<NotesPage />, { route: '/notes' });

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('sortBy=updatedAt&sortDirection=desc'),
        expect.any(Object),
      );
    });

    fireEvent.click(screen.getByLabelText('筛选'));
    expect(document.body.style.position).toBe('fixed');
    fireEvent.click(screen.getByText('由近到远'));
    fireEvent.click(screen.getByRole('button', { name: '完成' }));

    await waitFor(() => expect(document.body.style.position).toBe(''));

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('sortBy=updatedAt&sortDirection=asc'),
        expect.any(Object),
      );
    });
  });

  it('expands the text note editor to fullscreen without leaving the page', async () => {
    mockFetchResponse({ total: 0, voiceTotal: 0, textTotal: 0, items: [] });

    renderWithRouter(<NotesPage />, { route: '/notes' });

    fireEvent.click(await screen.findByLabelText('文字'));

    const expandButton = await screen.findByLabelText('扩展到全屏');
    const sheet = expandButton.closest('.note-editor-sheet');
    expect(sheet).not.toHaveClass('is-fullscreen');

    fireEvent.change(screen.getByPlaceholderText('标题'), { target: { value: '保留中的笔记' } });
    fireEvent.click(expandButton);

    expect(sheet).toHaveClass('is-fullscreen');
    expect(screen.getByLabelText('退出全屏')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('标题')).toHaveValue('保留中的笔记');
    expect(screen.getByText(/笔记列表/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('退出全屏'));
    expect(sheet).not.toHaveClass('is-fullscreen');
    expect(screen.getByLabelText('扩展到全屏')).toBeInTheDocument();
  });

  it('minimizes the text note editor with one press while the keyboard is open', async () => {
    const listeners = new Map<string, Set<EventListener>>();
    const viewport = {
      height: 800,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        const typeListeners = listeners.get(type) ?? new Set<EventListener>();
        typeListeners.add(listener);
        listeners.set(type, typeListeners);
      }),
      removeEventListener: vi.fn((type: string, listener: EventListener) => {
        listeners.get(type)?.delete(listener);
      }),
    };
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });
    const dispatchViewportEvent = (type: string) => {
      listeners.get(type)?.forEach((listener) => listener(new Event(type)));
    };
    mockFetchResponse({ total: 0, voiceTotal: 0, textTotal: 0, items: [] });

    renderWithRouter(<NotesPage />, { route: '/notes' });
    fireEvent.click(await screen.findByLabelText('文字'));

    fireEvent.click(await screen.findByLabelText('扩展到全屏'));
    expect(screen.getByLabelText('退出全屏').closest('.note-editor-sheet'))
      .toHaveClass('is-fullscreen');

    const titleInput = screen.getByPlaceholderText('标题');
    fireEvent.pointerDown(titleInput);
    titleInput.focus();
    expect(titleInput).toHaveFocus();
    viewport.height = 420;
    viewport.offsetTop = 160;
    dispatchViewportEvent('resize');

    const minimizeButton = await screen.findByLabelText('退出全屏');
    const sheet = minimizeButton.closest('.note-editor-sheet');
    const overlay = minimizeButton.closest<HTMLElement>('.note-editor-overlay');
    await waitFor(() => expect(sheet).toHaveClass('is-keyboard-open'));

    fireEvent.pointerDown(minimizeButton);

    expect(sheet).not.toHaveClass('is-fullscreen');
    expect(screen.getByLabelText('扩展到全屏')).toBeInTheDocument();
    expect(titleInput).not.toHaveFocus();

    // Safari may retarget the compatibility click to the backdrop after the
    // keyboard dismissal moves the sheet. That click must not close the editor.
    fireEvent.click(overlay!);
    expect(screen.getByPlaceholderText('标题')).toBeInTheDocument();

    // A deliberate backdrop press still closes the half sheet.
    fireEvent.pointerDown(overlay!);
    fireEvent.click(overlay!);
    expect(screen.queryByPlaceholderText('标题')).not.toBeInTheDocument();
  });

  it('restores the Safari viewport before resizing the editor after keyboard dismissal', async () => {
    const listeners = new Map<string, Set<EventListener>>();
    const viewport = {
      height: 800,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        const typeListeners = listeners.get(type) ?? new Set<EventListener>();
        typeListeners.add(listener);
        listeners.set(type, typeListeners);
      }),
      removeEventListener: vi.fn((type: string, listener: EventListener) => {
        listeners.get(type)?.delete(listener);
      }),
    };
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });
    const dispatchViewportEvent = (type: string) => {
      listeners.get(type)?.forEach((listener) => listener(new Event(type)));
    };
    mockFetchResponse({ total: 0, voiceTotal: 0, textTotal: 0, items: [] });

    renderWithRouter(<NotesPage />, { route: '/notes' });
    fireEvent.click(await screen.findByLabelText('文字'));

    const titleInput = screen.getByPlaceholderText('标题');
    const sheet = titleInput.closest<HTMLElement>('.note-editor-sheet');
    const overlay = titleInput.closest<HTMLElement>('.note-editor-overlay');
    fireEvent.pointerDown(titleInput);

    expect(overlay).not.toHaveClass('has-keyboard-backdrop');

    viewport.height = 420;
    viewport.offsetTop = 160;
    dispatchViewportEvent('resize');
    fireEvent.focus(titleInput);
    await waitFor(() => {
      expect(sheet).toHaveClass('is-keyboard-open');
      expect(sheet).toHaveStyle({ height: '420px' });
      expect(overlay).toHaveClass('has-keyboard-backdrop');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('160px');
    });

    fireEvent.blur(titleInput, { relatedTarget: null });

    expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('800px');
    expect(overlay).toHaveClass('has-keyboard-backdrop');
    await waitFor(() => {
      expect(sheet).not.toHaveClass('is-keyboard-open');
      expect(sheet).toHaveStyle({ height: '496px' });
    });
  });

  it('clears the editor keyboard backdrop when the viewport recovers without blur', async () => {
    const listeners = new Map<string, Set<EventListener>>();
    const viewport = {
      height: 800,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        const typeListeners = listeners.get(type) ?? new Set<EventListener>();
        typeListeners.add(listener);
        listeners.set(type, typeListeners);
      }),
      removeEventListener: vi.fn((type: string, listener: EventListener) => {
        listeners.get(type)?.delete(listener);
      }),
    };
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });
    const dispatchViewportEvent = (type: string) => {
      listeners.get(type)?.forEach((listener) => listener(new Event(type)));
    };
    mockFetchResponse({ total: 0, voiceTotal: 0, textTotal: 0, items: [] });

    renderWithRouter(<NotesPage />, { route: '/notes' });
    fireEvent.click(await screen.findByLabelText('文字'));

    const titleInput = screen.getByPlaceholderText('标题');
    const sheet = titleInput.closest<HTMLElement>('.note-editor-sheet');
    const overlay = titleInput.closest<HTMLElement>('.note-editor-overlay');
    fireEvent.focus(titleInput);

    viewport.height = 420;
    dispatchViewportEvent('resize');
    await waitFor(() => {
      expect(sheet).toHaveClass('is-keyboard-open');
      expect(overlay).toHaveClass('has-keyboard-backdrop');
    });

    viewport.height = 800;
    dispatchViewportEvent('resize');

    await waitFor(() => {
      expect(sheet).not.toHaveClass('is-keyboard-open');
      expect(overlay).not.toHaveClass('has-keyboard-backdrop');
    }, { timeout: 1500 });
  });

  it('switches between Markdown and visual editing while keeping the new note content in sync', async () => {
    mockFetchResponse({ total: 0, voiceTotal: 0, textTotal: 0, items: [] });

    renderWithRouter(<NotesPage />, { route: '/notes' });

    fireEvent.click(await screen.findByLabelText('文字'));
    await screen.findByRole('textbox', { name: '笔记正文' });
    fireEvent.change(screen.getByPlaceholderText('标题'), { target: { value: '切换模式笔记' } });

    fireEvent.click(screen.getByRole('button', { name: '源格式' }));
    const sourceInput = screen.getByRole('textbox', { name: 'Markdown 源码' });
    fireEvent.change(sourceInput, { target: { value: '## 核心判断\n\n源码内容' } });

    fireEvent.click(screen.getByRole('button', { name: '可视化' }));
    expect(await screen.findByRole('heading', { level: 2, name: '核心判断' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '源格式' }));
    expect(screen.getByRole('textbox', { name: 'Markdown 源码' }))
      .toHaveValue('## 核心判断\n\n源码内容\n');

    fireEvent.click(screen.getByRole('button', { name: '完成' }));

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/notes'),
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"contentMarkdown":"## 核心判断\\n\\n源码内容\\n"'),
        }),
      );
    });
  });

  it('does not show an add-tags button in the new text note editor', async () => {
    mockFetchResponse({ total: 0, voiceTotal: 0, textTotal: 0, items: [] });

    renderWithRouter(<NotesPage />, { route: '/notes' });

    fireEvent.click(await screen.findByLabelText('文字'));
    expect(screen.queryByRole('textbox', { name: '标签' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '添加标签' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('标题'), { target: { value: '无标签的新笔记' } });
    fireEvent.click(screen.getByRole('button', { name: '完成' }));

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/notes'),
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"tags":[]'),
        }),
      );
    });
  });
});
