import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { NoteDetailPage } from '@/pages/NoteDetailPage';
import { cancelMobileViewportRestore } from '@/utils/mobile-viewport';
import { mockFetchResponse } from '../test-utils';

describe('NoteDetailPage', () => {
  const originalVisualViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');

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
    vi.restoreAllMocks();
  });

  it('keeps the tag sheet compact while entering a new tag', async () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 704,
      width: 390,
      offsetTop: 0,
      offsetLeft: 0,
      pageTop: 0,
      pageLeft: 0,
      scale: 1,
    });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '已有笔记',
      tags: [],
      contentMarkdown: '正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '正文内容',
      audioLength: null,
    });

    render(
      <MemoryRouter initialEntries={['/notes/note-1']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '管理标签' }));
    fireEvent.click(screen.getByRole('button', { name: '新增...' }));

    const input = screen.getByPlaceholderText('输入新标签');
    await waitFor(() => expect(input).toHaveFocus());
    expect(document.querySelector('.tag-manage-sheet-overlay')).toHaveClass('has-keyboard-backdrop');
    expect(document.querySelectorAll('.tag-manage-sheet-backdrop')).toHaveLength(1);
    expect(document.querySelector('.tag-manage-sheet')).toHaveClass('note-detail-tag-manage-sheet');
    expect(document.querySelector('.tag-manage-sheet')).not.toHaveClass('is-keyboard-open');
    expect(document.querySelector('.tag-manage-sheet')).toHaveStyle({
      height: '528px',
      maxHeight: '528px',
    });

    viewport.height = 360;
    viewport.dispatchEvent(new Event('resize'));

    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('360px');
      expect(document.querySelector('.tag-manage-sheet')).toHaveStyle({
        height: '270px',
        maxHeight: '270px',
      });
    });
    expect(document.querySelector('.tag-manage-sheet')).not.toHaveClass('is-keyboard-open');

    fireEvent.blur(input, { relatedTarget: null });
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('704px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('0px');
    });
  });

  it('grows the tag input with its text and stops at the sheet width', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '已有笔记',
      tags: ['已有标签'],
      contentMarkdown: '正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '正文内容',
      audioLength: null,
    });

    render(
      <MemoryRouter initialEntries={['/notes/note-1']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '管理标签' }));
    const chips = document.querySelector('.tag-manage-chips') as HTMLDivElement;
    Object.defineProperty(chips, 'clientWidth', { configurable: true, value: 180 });
    const measure = document.querySelector('.tag-manage-input-measure') as HTMLSpanElement;
    vi.spyOn(measure, 'getBoundingClientRect').mockImplementation(() => ({
      width: (measure.textContent?.length ?? 0) * 20 + 30,
      height: 34,
      top: 0,
      right: 0,
      bottom: 34,
      left: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }));

    fireEvent.click(screen.getByRole('button', { name: '新增...' }));
    const input = screen.getByPlaceholderText('输入新标签');
    expect(measure).toHaveTextContent('');

    fireEvent.change(input, { target: { value: '新标签' } });
    expect(input).toHaveValue('新标签');
    expect(measure).toHaveTextContent('新标签');
    expect(input).toHaveStyle({ width: '114px' });

    fireEvent.change(input, { target: { value: '这是一个很长标签' } });
    expect(input).toHaveValue('新标签');
    expect(screen.getByRole('status')).toHaveTextContent('单个标签长度已达到上限');

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: '新标签继续输入也不允许' } });
    expect(input).toHaveValue('新标签');
    fireEvent.compositionEnd(input, { data: '继续输入也不允许' });
    expect(input).toHaveValue('新标签');

    fireEvent.change(input, { target: { value: '短标签' } });
    expect(input).toHaveValue('短标签');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('edits a tag after double-clicking it', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '已有笔记',
      tags: ['已有标签'],
      contentMarkdown: '正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '正文内容',
      audioLength: null,
    });

    render(
      <MemoryRouter initialEntries={['/notes/note-1']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.doubleClick(await screen.findByTitle('双击编辑标签'));
    const input = await screen.findByRole('textbox', { name: '编辑标签 已有标签' });
    expect(input).toHaveValue('已有标签');

    fireEvent.change(input, { target: { value: '更新标签' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(document.querySelector('.tag-manage-chip-label')).toHaveTextContent('更新标签');
    expect(screen.getByRole('button', { name: '新增...' })).toBeInTheDocument();
  });

  it('removes the save button and commits tag drafts only when the sheet closes', async () => {
    const note = {
      id: 'note-1',
      noteType: 'text' as const,
      sourceType: 'user' as const,
      sourceName: null,
      status: 'active' as const,
      title: '已有笔记',
      tags: ['旧标签'],
      contentMarkdown: '正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '正文内容',
      audioLength: null,
    };
    mockFetchResponse(note);

    render(
      <MemoryRouter initialEntries={['/notes/note-1']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '管理标签' }));
    expect(screen.queryByRole('button', { name: '保存' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '删除标签 旧标签' }));
    fireEvent.click(screen.getByRole('button', { name: '新增...' }));
    fireEvent.change(screen.getByPlaceholderText('输入新标签'), { target: { value: '新标签' } });

    const updatedNote = { ...note, tags: ['新标签'] };
    vi.mocked(globalThis.fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve(updatedNote),
      text: () => Promise.resolve(JSON.stringify(updatedNote)),
    } as Response);

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    await waitFor(() => expect(screen.queryByText('标签管理')).not.toBeInTheDocument());
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/notes/note-1'),
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ tags: ['新标签'] }),
      }),
    );
    expect(screen.getByText('新标签')).toBeInTheDocument();
    expect(screen.queryByText('旧标签')).not.toBeInTheDocument();
  });

  it('closes the action sheet before navigating to the editor', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '已有笔记',
      tags: [],
      contentMarkdown: '正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '正文内容',
      audioLength: null,
    });

    render(
      <MemoryRouter initialEntries={['/notes/note-1']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
          <Route path="/notes/:id/edit" element={<div>编辑器路由</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }));
    const editLink = screen.getByRole('link', { name: '编辑笔记' });
    expect(screen.getByText('复制笔记')).toBeInTheDocument();

    fireEvent.click(editLink);

    expect(screen.queryByText('复制笔记')).not.toBeInTheDocument();
    expect(screen.getByText('编辑器路由')).toBeInTheDocument();
  });

  it('shows only the content tab for a text note', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '已有笔记',
      tags: [],
      contentMarkdown: '正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '正文内容',
      audioLength: null,
    });

    render(
      <MemoryRouter initialEntries={['/notes/note-1']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const contentTab = await screen.findByRole('button', { name: '笔记内容' });
    expect(contentTab).toHaveClass('active');
    expect(screen.queryByRole('button', { name: '录音原文' })).not.toBeInTheDocument();
  });

  it('opens the editor when the note body is double-clicked', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '已有笔记',
      tags: [],
      contentMarkdown: '双击这段正文',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '双击这段正文',
      audioLength: null,
    });

    render(
      <MemoryRouter initialEntries={['/notes/note-1']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
          <Route path="/notes/:id/edit" element={<div>编辑页面</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.doubleClick(await screen.findByText('双击这段正文'));

    expect(await screen.findByText('编辑页面')).toBeInTheDocument();
  });

  it('opens the editor when the blank area of the note body is double-clicked', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '已有笔记',
      tags: [],
      contentMarkdown: '简短正文',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '简短正文',
      audioLength: null,
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/notes/note-1']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
          <Route path="/notes/:id/edit" element={<div>编辑页面</div>} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByText('简短正文');
    const editableContent = container.querySelector('.note-detail-editable-content');
    expect(editableContent).toBeInTheDocument();

    fireEvent.doubleClick(editableContent!);

    expect(await screen.findByText('编辑页面')).toBeInTheDocument();
  });

  it('returns to the assistant route when opened from the saved-note dialog', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '助手保存的笔记',
      tags: [],
      contentMarkdown: '正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '正文内容',
      audioLength: null,
    });

    render(
      <MemoryRouter
        initialEntries={['/assistant', '/notes/note-1?from=assistant']}
        initialIndex={1}
      >
        <Routes>
          <Route path="/assistant" element={<div>跳出前的投资助手</div>} />
          <Route path="/notes/:id" element={<NoteDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '返回' }));

    expect(await screen.findByText('跳出前的投资助手')).toBeInTheDocument();
  });

  it('returns to the memory page when opened from the memory timeline', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '记忆库里的笔记',
      tags: [],
      contentMarkdown: '正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '正文内容',
      audioLength: null,
    });

    render(
      <MemoryRouter initialEntries={['/notes/note-1?from=memory']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
          <Route path="/notes/memory" element={<div>返回后的记忆库</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '返回' }));

    expect(await screen.findByText('返回后的记忆库')).toBeInTheDocument();
  });

  it('returns to the timeline page when opened from the standalone timeline', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '时间线里的笔记',
      tags: [],
      contentMarkdown: '正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '正文内容',
      audioLength: null,
    });

    render(
      <MemoryRouter initialEntries={['/notes/note-1?from=timeline']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
          <Route path="/notes/timeline" element={<div>返回后的时间线</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '返回' }));

    expect(await screen.findByText('返回后的时间线')).toBeInTheDocument();
  });

  it('returns to topic management when opened from a topic note list', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '专题里的笔记',
      tags: ['半导体'],
      contentMarkdown: '正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '正文内容',
      audioLength: null,
    });

    render(
      <MemoryRouter initialEntries={['/notes/note-1?from=topic-research']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
          <Route path="/topic-research" element={<div>返回后的专题管理</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '返回' }));

    expect(await screen.findByText('返回后的专题管理')).toBeInTheDocument();
  });

  it('returns to the selected calendar date when opened from the calendar page', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '日历当天笔记',
      tags: [],
      contentMarkdown: '正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-14',
      updatedAt: '2026-07-14',
      summary: '正文内容',
      audioLength: null,
    });

    render(
      <MemoryRouter initialEntries={['/notes/note-1?from=calendar&date=2026-07-14']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetailPage />} />
          <Route path="/calendar" element={<div>07月14日的日历页面</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '返回' }));

    expect(await screen.findByText('07月14日的日历页面')).toBeInTheDocument();
  });
});
