import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { MemoryPage } from '@/pages/MemoryPage';
import { TimelinePage } from '@/pages/TimelinePage';

const currentNote = {
  id: 'note-1',
  noteType: 'text',
  sourceType: 'user',
  sourceName: null,
  status: 'active',
  title: '版本控制笔记',
  tags: [],
  contentMarkdown: '当前正文',
  audioPath: null,
  transcript: null,
  publishedAt: null,
  createdAt: '2026-07-14T15:54:00+08:00',
  updatedAt: '2026-07-14T18:25:00+08:00',
  summary: '当前正文',
  audioLength: null,
};

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  } as Response;
}

const initialProfile = {
  enabled: true,
  version: 5,
  items: [
    { memoryId: 'answer-style', category: 'response_preference', origin: 'user_manual', content: '回答简洁，先给结论，再展开关键依据。', createdAt: '2026-07-01', updatedAt: '2026-07-01' },
    { memoryId: 'analysis-style', category: 'analysis_preference', origin: 'realtime_extractor', content: '分析股票时先讲风险，再讲结论。', createdAt: '2026-07-01', updatedAt: '2026-07-01' },
    { memoryId: 'long-term', category: 'long_term_interest', origin: 'realtime_extractor', content: '长期关注创新药出海与商业化进展。', createdAt: '2026-07-01', updatedAt: '2026-07-01' },
    { memoryId: 'current-goal', category: 'current_goal', origin: 'summarizer', content: '正在建立公司估值与跟踪模板。', createdAt: '2026-07-01', updatedAt: '2026-07-01' },
    { memoryId: 'privacy', category: 'user_boundary', origin: 'user_manual', content: '不要记录持仓、成本价和资产规模。', createdAt: '2026-07-01', updatedAt: '2026-07-01' },
  ],
};

const initialOperations = {
  total: 2,
  items: [
    {
      operationId: 'operation-realtime-update',
      memoryId: 'analysis-style',
      operation: 'update',
      origin: 'realtime_extractor',
      category: 'analysis_preference',
      content: '分析股票时先讲风险，再讲结论。',
      previousCategory: 'analysis_preference',
      previousContent: '分析股票时先讲结论。',
      queryId: 'query-risk-first',
      sessionId: 'session-risk-style',
      triggerQuery: '以后分析股票时先讲风险，再讲结论',
      sessionTitle: '股票分析偏好',
      taskId: null,
      evidence: null,
      profileVersion: 5,
      createdAt: '2026-07-14T18:25:00+08:00',
    },
    {
      operationId: 'operation-manual-add',
      memoryId: 'answer-style',
      operation: 'add',
      origin: 'user_manual',
      category: 'response_preference',
      content: '回答简洁，先给结论，再展开关键依据。',
      previousCategory: null,
      previousContent: null,
      queryId: null,
      sessionId: null,
      triggerQuery: null,
      sessionTitle: null,
      taskId: null,
      evidence: null,
      profileVersion: 1,
      createdAt: '2026-07-01T10:00:00+08:00',
    },
  ],
};

function installFetch(
  noteHandler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
) {
  let profile = structuredClone(initialProfile);
  let nextMemoryId = 1;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.includes('/user-profile')) return noteHandler(input, init);

    if (url.includes('/user-profile/operations')) {
      return response(initialOperations);
    }

    if (url.endsWith('/enabled') && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { enabled: boolean };
      profile = { ...profile, enabled: body.enabled, version: profile.version + 1 };
    } else if (url.endsWith('/mutations') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as {
        operations: Array<{
          operation: 'add' | 'update' | 'delete';
          memoryId?: string;
          category?: string;
          content?: string;
        }>;
      };
      let items = [...profile.items];
      for (const operation of body.operations) {
        if (operation.operation === 'add') {
          items.push({
            memoryId: `memory-new-${nextMemoryId++}`,
            category: operation.category,
            origin: 'user_manual',
            content: operation.content,
            createdAt: '2026-07-02',
            updatedAt: '2026-07-02',
          } as typeof items[number]);
        } else if (operation.operation === 'update') {
          items = items.map((item) => item.memoryId === operation.memoryId
            ? { ...item, category: operation.category, content: operation.content, updatedAt: '2026-07-02' } as typeof item
            : item);
        } else {
          items = items.filter((item) => item.memoryId !== operation.memoryId);
        }
      }
      profile = { ...profile, version: profile.version + 1, items };
    } else if (url.includes('/items/') && init?.method === 'PUT') {
      const memoryId = decodeURIComponent(url.split('/items/')[1]);
      const body = JSON.parse(String(init.body)) as { category: string; content: string };
      profile = {
        ...profile,
        version: profile.version + 1,
        items: profile.items.map((item) => item.memoryId === memoryId
          ? { ...item, category: body.category, content: body.content, updatedAt: '2026-07-02' }
          : item),
      } as typeof profile;
    } else if (url.includes('/items/') && init?.method === 'DELETE') {
      const memoryId = decodeURIComponent(url.split('/items/')[1]);
      profile = {
        ...profile,
        version: profile.version + 1,
        items: profile.items.filter((item) => item.memoryId !== memoryId),
      };
    } else if (url.endsWith('/items') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { category: string; content: string };
      profile = {
        ...profile,
        version: profile.version + 1,
        items: [...profile.items, {
          memoryId: 'memory-new',
          category: body.category,
          origin: 'user_manual',
          content: body.content,
          createdAt: '2026-07-02',
          updatedAt: '2026-07-02',
        }],
      } as typeof profile;
    } else if (url.endsWith('/items') && init?.method === 'DELETE') {
      profile = { ...profile, version: profile.version + 1, items: [] };
    }
    return response(profile);
  }) as typeof fetch;
}

function installTimelineResponses(...bodies: unknown[]) {
  let index = 0;
  installFetch(() => Promise.resolve(response(bodies[Math.min(index++, bodies.length - 1)])));
}

function noteFetchCalls() {
  return (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls
    .filter(([input]) => !String(input).includes('/user-profile'));
}

function renderPage() {
  function NoteDetailProbe() {
    const location = useLocation();
    return <div>当前笔记详情页{location.search}</div>;
  }

  function AssistantProbe() {
    const location = useLocation();
    const state = location.state as { memoryQueryId?: string } | null;
    return <div>当前助手会话：{state?.memoryQueryId}</div>;
  }

  return render(
    <MemoryRouter initialEntries={['/notes/memory']}>
      <Routes>
        <Route path="/notes/memory" element={<MemoryPage />} />
        <Route path="/notes/:id" element={<NoteDetailProbe />} />
        <Route path="/assistant" element={<AssistantProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderTimelinePage() {
  function NoteDetailProbe() {
    const location = useLocation();
    return <div>当前笔记详情页{location.search}</div>;
  }

  return render(
    <MemoryRouter initialEntries={['/notes/timeline']}>
      <Routes>
        <Route path="/notes/timeline" element={<TimelinePage />} />
        <Route path="/notes/:id" element={<NoteDetailProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('MemoryPage', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows the user profile without the note timeline', async () => {
    installTimelineResponses({
      total: 2,
      items: [
        {
          id: 'version-2',
          noteId: 'note-1',
          versionNumber: 2,
          action: 'update',
          lifecycleStatus: 'active',
          noteDeleted: false,
          noteTitle: '版本控制笔记',
          occurredAt: '2026-07-14T18:25:00+08:00',
        },
        {
          id: 'version-1',
          noteId: 'note-1',
          versionNumber: 1,
          action: 'create',
          lifecycleStatus: 'expired',
          noteDeleted: false,
          noteTitle: '版本控制笔记',
          occurredAt: '2026-07-14T15:54:00+08:00',
        },
      ],
    });

    renderPage();

    const profile = screen.getByRole('heading', { name: '用户画像' }).closest('section');
    expect(profile).toBeInTheDocument();
    expect(await within(profile as HTMLElement).findByText('回答偏好')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '时间线' })).not.toBeInTheDocument();
    expect(noteFetchCalls()).toHaveLength(0);
  });

  it('shows memory operation history and opens its source conversation', async () => {
    installTimelineResponses({ total: 0, hasMore: false, items: [] });
    renderPage();

    const historySection = screen.getByRole('heading', { name: '记忆变更记录' }).closest('section');
    expect(historySection).toBeInTheDocument();
    expect(await within(historySection as HTMLElement).findByText('修改前')).toBeInTheDocument();
    expect(within(historySection as HTMLElement).getByText('分析股票时先讲结论。')).toBeInTheDocument();
    expect(within(historySection as HTMLElement).getByText('触发：以后分析股票时先讲风险，再讲结论')).toBeInTheDocument();
    expect(within(historySection as HTMLElement).getByText('手动添加')).toBeInTheDocument();

    fireEvent.click(within(historySection as HTMLElement).getByRole('button', { name: '查看原对话' }));

    expect(await screen.findByText('当前助手会话：query-risk-first')).toBeInTheDocument();
    expect(sessionStorage.getItem('investmentAssistantResumeSessionId')).toBe('session-risk-style');
  });

  it('always shows the five fixed categories without category add or delete actions', async () => {
    installTimelineResponses({ total: 0, hasMore: false, items: [] });
    renderPage();
    const profileSection = screen.getByRole('heading', { name: '用户画像' }).closest('section') as HTMLElement;
    await within(profileSection).findByText('回答偏好');

    expect(Array.from(profileSection.querySelectorAll('.memory-profile-category-copy strong'))
      .map((element) => element.textContent)).toEqual([
      '回答偏好',
      '分析偏好',
      '长期关注',
      '当前目标',
      '用户边界',
    ]);
    expect(within(profileSection).queryByRole('button', { name: '新增画像分类' })).not.toBeInTheDocument();
    expect(within(profileSection).queryByRole('button', { name: /删除.*分类/ })).not.toBeInTheDocument();
  });

  it('keeps the five fixed categories visible while the user profile is disabled', async () => {
    installTimelineResponses({ total: 0, hasMore: false, items: [] });
    renderPage();
    const profileSection = screen.getByRole('heading', { name: '用户画像' }).closest('section') as HTMLElement;
    await within(profileSection).findByText('回答偏好');

    fireEvent.click(screen.getByRole('switch', { name: '启用用户画像' }));
    await waitFor(() => expect(screen.getByRole('switch', { name: '启用用户画像' }))
      .toHaveAttribute('aria-checked', 'false'));

    expect(profileSection.querySelectorAll('.memory-profile-item')).toHaveLength(5);
    expect(profileSection.querySelector('.memory-profile-list')).toHaveClass('is-disabled');
  });

  it('edits a category as multiple independent memory items', async () => {
    installTimelineResponses({ total: 0, hasMore: false, items: [] });
    renderPage();
    await within(screen.getByRole('heading', { name: '用户画像' }).closest('section') as HTMLElement)
      .findByText('回答偏好');

    const privacyGroup = screen.getByText('不要记录持仓、成本价和资产规模。').closest('article');
    expect(privacyGroup).toBeInTheDocument();
    fireEvent.click(within(privacyGroup as HTMLElement).getByRole('button', { name: '编辑' }));

    const dialog = screen.getByRole('dialog', { name: '编辑记忆' });
    expect(within(dialog).getByText('用户边界')).toHaveClass('memory-profile-editor-header-category');
    expect(within(dialog).queryByRole('button', { name: '记忆分类' })).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('记忆内容 1'))
      .toHaveValue('不要记录持仓、成本价和资产规模。');
    expect(within(dialog).getByLabelText('记忆内容 1')).not.toHaveFocus();
    fireEvent.change(within(dialog).getByLabelText('记忆内容 1'), { target: { value: '编辑后的记忆内容' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '新增记忆' }));
    expect(within(dialog).getByLabelText('记忆内容 2')).toHaveFocus();
    fireEvent.change(within(dialog).getByLabelText('记忆内容 2'), { target: { value: '不要保存券商账号信息。' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));

    const editedItem = (await screen.findByText('编辑后的记忆内容', { selector: 'p' })).closest('article');
    expect(within(editedItem as HTMLElement).getByText('用户边界')).toBeInTheDocument();
    expect(within(editedItem as HTMLElement).getByText('不要保存券商账号信息。')).toBeInTheDocument();
    expect(within(editedItem as HTMLElement).getByText('2条')).toBeInTheDocument();
    expect(screen.queryByText('不要记录持仓、成本价和资产规模。')).not.toBeInTheDocument();
  });

  it('deletes an existing memory item by its memory id from the category editor', async () => {
    installTimelineResponses({ total: 0, hasMore: false, items: [] });
    renderPage();
    const profileSection = screen.getByRole('heading', { name: '用户画像' }).closest('section') as HTMLElement;
    await within(profileSection).findByText('回答偏好');

    const privacyGroup = screen.getByText('不要记录持仓、成本价和资产规模。').closest('article');
    fireEvent.click(within(privacyGroup as HTMLElement).getByRole('button', { name: '编辑' }));
    const dialog = screen.getByRole('dialog', { name: '编辑记忆' });
    fireEvent.click(within(dialog).getByRole('button', { name: '删除第 1 条记忆' }));
    expect(within(dialog).getByText('该分类将保留为空')).toBeInTheDocument();
    expect(within(dialog).getByText('保存后将删除全部记忆，但不会删除分类')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(screen.queryByText('不要记录持仓、成本价和资产规模。')).not.toBeInTheDocument();
      expect(screen.getByText('(4条)')).toBeInTheDocument();
    });
    const emptyPrivacyGroup = within(profileSection).getByText('用户边界').closest('article');
    expect(emptyPrivacyGroup).toBeInTheDocument();
    expect(within(emptyPrivacyGroup as HTMLElement).getByText('0条')).toBeInTheDocument();
    expect(within(emptyPrivacyGroup as HTMLElement).getByText('暂无记忆')).toBeInTheDocument();
    const mutationCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.find(
      ([input]) => String(input).endsWith('/user-profile/mutations'),
    );
    expect(JSON.parse(String(mutationCall?.[1]?.body)).operations).toEqual([
      { operation: 'delete', memoryId: 'privacy' },
    ]);
  });

  it('does not offer a bulk clear action for profile memories', async () => {
    installTimelineResponses({ total: 0, hasMore: false, items: [] });
    renderPage();
    await within(screen.getByRole('heading', { name: '用户画像' }).closest('section') as HTMLElement)
      .findByText('回答偏好');

    expect(screen.queryByRole('button', { name: '清空' })).not.toBeInTheDocument();
  });

  it('loads exactly one older month each time the bottom is reached', async () => {
    const monthlyItems = [
      {
        id: 'version-july',
        noteId: 'note-july',
        versionNumber: 1,
        action: 'create',
        lifecycleStatus: 'active',
        noteDeleted: false,
        noteTitle: '七月笔记',
        occurredAt: '2026-07-14T10:00:00+08:00',
      },
      {
        id: 'version-june',
        noteId: 'note-june',
        versionNumber: 1,
        action: 'create',
        lifecycleStatus: 'active',
        noteDeleted: false,
        noteTitle: '六月笔记',
        occurredAt: '2026-06-14T10:00:00+08:00',
      },
      {
        id: 'version-may',
        noteId: 'note-may',
        versionNumber: 1,
        action: 'create',
        lifecycleStatus: 'active',
        noteDeleted: false,
        noteTitle: '五月笔记',
        occurredAt: '2026-05-14T10:00:00+08:00',
      },
    ];
    installTimelineResponses(
      { total: 1, hasMore: true, items: [monthlyItems[0]] },
      { total: 1, hasMore: true, items: [monthlyItems[1]] },
      { total: 1, hasMore: false, items: [monthlyItems[2]] },
    );

    renderTimelinePage();

    expect(screen.getByRole('heading', { name: '时间线', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '笔记操作记录', level: 2 })).toBeInTheDocument();
    expect(await screen.findByText('7月14日')).toBeInTheDocument();
    expect(screen.queryByText('6月14日')).not.toBeInTheDocument();
    expect(noteFetchCalls()).toHaveLength(1);

    await waitFor(() => {
      fireEvent.scroll(window);
      expect(noteFetchCalls()).toHaveLength(2);
    });
    expect(await screen.findByText('6月14日')).toBeInTheDocument();
    expect(screen.queryByText('5月14日')).not.toBeInTheDocument();

    fireEvent.scroll(window);
    expect(noteFetchCalls()).toHaveLength(2);

    fireEvent(window, new Event('scrollend'));
    await waitFor(() => {
      fireEvent.scroll(window);
      expect(noteFetchCalls()).toHaveLength(3);
    });
    expect(await screen.findByText('5月14日')).toBeInTheDocument();
    expect(screen.getByText('已经到底了')).toBeInTheDocument();

    const requestUrls = noteFetchCalls()
      .map(([input]) => new URL(String(input)));
    expect(requestUrls[0].searchParams.get('from')).toBeTruthy();
    expect(requestUrls[0].searchParams.get('before')).toBeTruthy();
    expect(requestUrls[1].searchParams.get('before')).toBe(requestUrls[0].searchParams.get('from'));
    expect(requestUrls[2].searchParams.get('before')).toBe(requestUrls[1].searchParams.get('from'));
  });

  it('opens a cyclic year-month picker from All and filters the selected month', async () => {
    installTimelineResponses(
      { total: 0, hasMore: false, items: [] },
      {
        total: 2,
        hasMore: false,
        items: [
          {
            id: 'version-june',
            noteId: 'note-june',
            versionNumber: 1,
            action: 'create',
            lifecycleStatus: 'active',
            noteDeleted: false,
            noteTitle: '六月笔记',
            occurredAt: '2025-06-15T10:00:00+08:00',
          },
          {
            id: 'version-july',
            noteId: 'note-july',
            versionNumber: 1,
            action: 'create',
            lifecycleStatus: 'active',
            noteDeleted: false,
            noteTitle: '七月笔记',
            occurredAt: '2025-07-01T00:00:00+08:00',
          },
        ],
      },
      { total: 0, hasMore: false, items: [] },
    );

    renderTimelinePage();
    expect(await screen.findByText('还没有笔记事件')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '全部' }));
    const dialog = screen.getByRole('dialog', { name: '选择日期' });
    expect(dialog).toBeInTheDocument();
    expect(document.body.style.position).toBe('fixed');

    const yearOption = dialog.querySelector<HTMLButtonElement>('[aria-label="选择年份"] [data-value="2025"]');
    const monthOption = dialog.querySelector<HTMLButtonElement>('[aria-label="选择月份"] [data-value="6"]');
    expect(yearOption).toBeInTheDocument();
    expect(monthOption).toBeInTheDocument();
    fireEvent.click(yearOption as HTMLButtonElement);
    fireEvent.click(monthOption as HTMLButtonElement);
    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));

    expect(await screen.findByRole('button', { name: '2025年6月' })).toBeInTheDocument();
    await waitFor(() => expect(noteFetchCalls()).toHaveLength(2));
    const selectedMonthUrl = new URL(String(
      noteFetchCalls()[1][0],
    ));
    expect(selectedMonthUrl.searchParams.get('from'))
      .toBe(new Date('2025-06-01T00:00:00+08:00').toISOString());
    expect(selectedMonthUrl.searchParams.get('before'))
      .toBe(new Date('2025-07-01T00:00:00+08:00').toISOString());
    expect(await screen.findByText('6月15日')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '创建了笔记《六月笔记》' })).toBeInTheDocument();
    expect(screen.queryByText('7月1日')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '创建了笔记《七月笔记》' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '2025年6月' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '选择日期' }))
      .getByRole('button', { name: '查看全部' }));
    expect(await screen.findByRole('button', { name: '全部' })).toBeInTheDocument();
    await waitFor(() => expect(noteFetchCalls()).toHaveLength(3));
  });

  it('opens the current detail page for create and update events', async () => {
    installFetch((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/notes/timeline')) {
        return Promise.resolve(response({
          total: 1,
          items: [{
            id: 'version-2',
            noteId: 'note-1',
            versionNumber: 2,
            action: 'update',
            lifecycleStatus: 'active',
            noteDeleted: false,
            noteTitle: '版本控制笔记',
            occurredAt: '2026-07-14T18:25:00+08:00',
          }],
        }));
      }
      return Promise.resolve(response(currentNote));
    });

    renderTimelinePage();
    fireEvent.click(await screen.findByRole('button', { name: '编辑了笔记《版本控制笔记》' }));

    expect(await screen.findByText('当前笔记详情页?from=timeline')).toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/notes/note-1'),
      expect.any(Object),
    );
  });

  it('shows the deleted-note message for delete events', async () => {
    installTimelineResponses({
      total: 1,
      items: [{
        id: 'version-3',
        noteId: 'note-1',
        versionNumber: 3,
        action: 'delete',
        lifecycleStatus: 'deleted',
        noteDeleted: true,
        noteTitle: '版本控制笔记',
        occurredAt: '2026-07-14T19:10:00+08:00',
      }],
    });

    renderTimelinePage();
    fireEvent.click(await screen.findByRole('button', { name: '删除了笔记《版本控制笔记》' }));

    expect(screen.getByRole('status')).toHaveTextContent('该笔记已删除，无法查看');
    await waitFor(() => expect(noteFetchCalls()).toHaveLength(1));
  });

  it('shows the deleted-note message for create and update events of a deleted note', async () => {
    installTimelineResponses({
      total: 2,
      items: [
        {
          id: 'version-2',
          noteId: 'note-1',
          versionNumber: 2,
          action: 'update',
          lifecycleStatus: 'expired',
          noteDeleted: true,
          noteTitle: '版本控制笔记',
          occurredAt: '2026-07-14T18:25:00+08:00',
        },
        {
          id: 'version-1',
          noteId: 'note-1',
          versionNumber: 1,
          action: 'create',
          lifecycleStatus: 'expired',
          noteDeleted: true,
          noteTitle: '版本控制笔记',
          occurredAt: '2026-07-14T15:54:00+08:00',
        },
      ],
    });

    renderTimelinePage();

    fireEvent.click(await screen.findByRole('button', { name: '创建了笔记《版本控制笔记》' }));
    expect(screen.getByRole('status')).toHaveTextContent('该笔记已删除，无法查看');

    fireEvent.click(screen.getByRole('button', { name: '编辑了笔记《版本控制笔记》' }));
    expect(screen.getByRole('status')).toHaveTextContent('该笔记已删除，无法查看');
    await waitFor(() => expect(noteFetchCalls()).toHaveLength(1));
  });
});
