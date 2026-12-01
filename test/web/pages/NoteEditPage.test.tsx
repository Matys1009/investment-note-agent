import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { NoteEditPage } from '@/pages/NoteEditPage';
import { cancelMobileViewportRestore } from '@/utils/mobile-viewport';
import { renderWithRouter, mockFetchResponse } from '../test-utils';

describe('NoteEditPage', () => {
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

  it('uses the fullscreen white surface while an existing note is loading', () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}));

    const { container } = render(
      <MemoryRouter initialEntries={['/notes/note-1/edit']}>
        <Routes>
          <Route path="/notes/:id/edit" element={<NoteEditPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(container.querySelector('main')).toHaveClass(
      'note-edit-fullscreen-page',
      'note-edit-loading-page',
    );
    expect(container.querySelector('.note-edit-page')).not.toBeInTheDocument();
  });

  it('creates a text note and calls onCreated', async () => {
    const createdNote = {
      id: 'new-id',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: 'Test Title',
      tags: [],
      contentMarkdown: 'Test content',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: 'Test content',
      audioLength: null,
    };
    mockFetchResponse(createdNote);

    const user = userEvent.setup();
    renderWithRouter(<NoteEditPage />, { route: '/notes/new' });

    await user.type(screen.getByPlaceholderText('请输入笔记标题'), 'Test Title');
    await screen.findByRole('textbox', { name: '笔记正文' });
    expect(screen.queryByRole('textbox', { name: '标签' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '添加标签' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '源格式' }));
    await user.type(screen.getByRole('textbox', { name: 'Markdown 源码' }), '## 新建判断');
    await user.click(screen.getByRole('button', { name: '可视化' }));
    expect(await screen.findByRole('heading', { level: 2, name: '新建判断' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '源格式' }));
    expect(screen.getByRole('textbox', { name: 'Markdown 源码' })).toHaveValue('## 新建判断\n');

    await user.click(screen.getByText('保存'));

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/notes'),
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"tags":[]'),
        }),
      );
    });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: expect.stringContaining('"contentMarkdown":"## 新建判断\\n"'),
      }),
    );
  });

  it('uses the rich-text toolbar to insert a standard markdown table', async () => {
    const user = userEvent.setup();
    renderWithRouter(<NoteEditPage />, { route: '/notes/new' });

    await screen.findByRole('textbox', { name: '笔记正文' });
    await user.click(screen.getByRole('button', { name: '插入' }));
    await user.click(screen.getByRole('menuitem', { name: '表格' }));
    await user.selectOptions(screen.getByRole('combobox', { name: '行数' }), '4');
    await user.selectOptions(screen.getByRole('combobox', { name: '列数' }), '2');
    await user.click(screen.getByRole('button', { name: '插入 4 行 2 列表格' }));

    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('closes the rich-text format menu after each selection and still allows formats to be combined', async () => {
    const user = userEvent.setup();
    renderWithRouter(<NoteEditPage />, { route: '/notes/new' });

    await screen.findByRole('textbox', { name: '笔记正文' });

    await user.click(screen.getByRole('button', { name: '格式' }));
    await user.click(screen.getByRole('menuitem', { name: '一级标题' }));
    expect(screen.queryByRole('menu', { name: '格式选项' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '格式' }));
    expect(screen.getByRole('menuitem', { name: '一级标题' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('menuitem', { name: '粗体' }));
    expect(screen.queryByRole('menu', { name: '格式选项' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '格式' }));
    expect(screen.getByRole('menuitem', { name: '一级标题' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('menuitem', { name: '粗体' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('portals the link dialog outside the transformed editor sheet', async () => {
    const user = userEvent.setup();
    renderWithRouter(<NoteEditPage />, { route: '/notes/new' });

    await screen.findByRole('textbox', { name: '笔记正文' });
    await user.click(screen.getByRole('button', { name: '插入' }));
    await user.click(screen.getByRole('menuitem', { name: '链接' }));

    const overlay = document.querySelector('.note-editor-link-overlay');
    expect(overlay).toBeInTheDocument();
    expect(overlay?.parentElement).toBe(document.body);

    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(document.querySelector('.note-editor-link-overlay')).not.toBeInTheDocument();
  });

  it('restores the Safari viewport when the portal link keyboard is dismissed', async () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 800,
      offsetTop: 0,
    });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });
    const user = userEvent.setup();
    renderWithRouter(<NoteEditPage />, { route: '/notes/new' });

    await screen.findByRole('textbox', { name: '笔记正文' });
    await user.click(screen.getByRole('button', { name: '插入' }));
    await user.click(screen.getByRole('menuitem', { name: '链接' }));

    const linkInput = screen.getByRole('textbox', { name: '链接地址' });
    await waitFor(() => expect(linkInput).toHaveFocus());
    viewport.height = 420;
    viewport.offsetTop = 160;
    document.documentElement.style.setProperty('--app-viewport-height', '420px');
    document.documentElement.style.setProperty('--app-viewport-offset-top', '160px');

    fireEvent.blur(linkInput, { relatedTarget: null });

    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('800px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('0px');
    });
  });

  it('opens an existing note in the fullscreen editor and supports editing Markdown source', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '已有笔记',
      tags: ['投资'],
      contentMarkdown: '## 核心判断\n\n正文内容',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '正文内容',
      audioLength: null,
    });

    const user = userEvent.setup();
    const { container } = render(
      <MemoryRouter initialEntries={['/notes/note-1/edit']}>
        <Routes>
          <Route path="/notes/:id/edit" element={<NoteEditPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('textbox', { name: '笔记正文' })).toBeInTheDocument();
    expect(container.querySelector('.note-editor-sheet')).toHaveClass('is-fullscreen', 'note-edit-fullscreen-sheet');
    expect(screen.queryByPlaceholderText('标题')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '标签' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '关闭' })).not.toBeInTheDocument();

    const sourceButton = screen.getByRole('button', { name: '源格式' });
    expect(sourceButton.parentElement?.firstElementChild).toBe(sourceButton);
    const formatButton = screen.getByRole('button', { name: '格式' });
    expect(sourceButton.parentElement).toContainElement(formatButton);
    await user.click(formatButton);
    expect(screen.getByRole('menuitem', { name: '正文' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '一级标题' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '二级标题' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '三级标题' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '小标题' })).not.toBeInTheDocument();
    await user.click(formatButton);
    await user.click(sourceButton);

    const sourceInput = screen.getByRole('textbox', { name: 'Markdown 源码' }) as HTMLTextAreaElement;
    expect(sourceInput).toHaveValue('## 核心判断\n\n正文内容\n');
    expect(sourceInput).toHaveClass('note-edit-source-input');
    const bodyStart = sourceInput.value.indexOf('正文内容');
    sourceInput.setSelectionRange(bodyStart, bodyStart + '正文内容'.length);
    await user.click(screen.getByRole('button', { name: '格式' }));
    await user.click(screen.getByRole('menuitem', { name: '粗体' }));
    expect(sourceInput).toHaveValue('## 核心判断\n\n**正文内容**\n');

    sourceInput.setSelectionRange(sourceInput.value.length, sourceInput.value.length);
    await user.click(screen.getByRole('button', { name: '插入' }));
    await user.click(screen.getByRole('menuitem', { name: '分割线' }));
    expect(sourceInput).toHaveValue('## 核心判断\n\n**正文内容**\n\n---');
    await user.click(screen.getByRole('button', { name: '可视化' }));
    expect(await screen.findByRole('separator')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '源格式' }));
    expect(sourceInput.value).toContain('\n---\n');

    await user.clear(sourceInput);
    await user.click(screen.getByRole('button', { name: '插入' }));
    await user.click(screen.getByRole('menuitem', { name: '表格' }));
    expect(screen.getByRole('dialog', { name: '选择表格大小' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '插入 3 行 3 列表格' }));
    expect(sourceInput.value).toContain('| 列 1 | 列 2 | 列 3 |');
    expect(sourceInput.value).toContain('| --- | --- | --- |');

    await user.clear(sourceInput);
    await user.click(screen.getByRole('button', { name: '格式' }));
    await user.click(screen.getByRole('menuitem', { name: '三级标题' }));
    expect(sourceInput).toHaveValue('### ');
    expect(sourceInput.selectionStart).toBe(4);

    await user.clear(sourceInput);
    await user.click(screen.getByRole('button', { name: '插入' }));
    await user.click(screen.getByRole('menuitem', { name: '无序列表' }));
    expect(sourceInput).toHaveValue('- ');
    expect(sourceInput.selectionStart).toBe(2);
    await user.click(screen.getByRole('button', { name: '可视化' }));
    expect((await screen.findByRole('listitem')).textContent).toBe('');
    await user.click(screen.getByRole('button', { name: '源格式' }));
    expect(sourceInput).toHaveValue('- \n');

    await user.clear(sourceInput);
    await user.click(screen.getByRole('button', { name: '插入' }));
    await user.click(screen.getByRole('menuitem', { name: '无序列表' }));
    await user.type(sourceInput, '第一项');
    await user.keyboard('{Enter}');
    expect(sourceInput).toHaveValue('- 第一项\n- ');
    await user.type(sourceInput, '第二项');
    await user.keyboard('{Enter}');
    expect(sourceInput).toHaveValue('- 第一项\n- 第二项\n- ');
    await user.keyboard('{Enter}');
    expect(sourceInput).toHaveValue('- 第一项\n- 第二项\n\n');

    await user.clear(sourceInput);
    await user.click(screen.getByRole('button', { name: '插入' }));
    await user.click(screen.getByRole('menuitem', { name: '有序列表' }));
    await user.type(sourceInput, '第一项');
    await user.keyboard('{Enter}');
    expect(sourceInput).toHaveValue('1. 第一项\n2. ');
    await user.type(sourceInput, '第二项');
    await user.keyboard('{Enter}');
    expect(sourceInput).toHaveValue('1. 第一项\n2. 第二项\n3. ');
    await user.keyboard('{Enter}');
    expect(sourceInput).toHaveValue('1. 第一项\n2. 第二项\n\n');
    await user.click(screen.getByRole('button', { name: '插入' }));
    await user.click(screen.getByRole('menuitem', { name: '有序列表' }));
    expect(sourceInput).toHaveValue('1. 第一项\n2. 第二项\n\n1. ');

    await user.clear(sourceInput);
    await user.click(screen.getByRole('button', { name: '插入' }));
    await user.click(screen.getByRole('menuitem', { name: '无序列表' }));
    await user.type(sourceInput, '列表项');
    await user.click(screen.getByRole('button', { name: '可视化' }));
    expect(await screen.findByRole('listitem')).toHaveTextContent('列表项');
    await user.click(screen.getByRole('button', { name: '源格式' }));
    expect(sourceInput).toHaveValue('- 列表项\n');

    await user.clear(sourceInput);
    await user.type(sourceInput, '## 更新判断\n\n源码已编辑');
    await user.click(screen.getByRole('button', { name: '可视化' }));
    expect(await screen.findByRole('heading', { level: 2, name: '更新判断' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '源格式' }));
    expect(screen.getByRole('textbox', { name: 'Markdown 源码' }))
      .toHaveValue('## 更新判断\n\n源码已编辑\n');

    await user.click(screen.getByRole('button', { name: '完成' }));

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenLastCalledWith(
        expect.stringContaining('/notes/note-1'),
        expect.objectContaining({
          method: 'PUT',
          body: expect.stringContaining('"contentMarkdown":"## 更新判断\\n\\n源码已编辑\\n"'),
        }),
      );
    });
    const updateRequest = vi.mocked(globalThis.fetch).mock.calls.at(-1)?.[1];
    expect(JSON.parse(String(updateRequest?.body))).toEqual({
      contentMarkdown: '## 更新判断\n\n源码已编辑\n',
    });
  });

  it('returns to the current note detail without saving draft changes', async () => {
    mockFetchResponse({
      id: 'note-1',
      noteType: 'text',
      sourceType: 'user',
      sourceName: null,
      status: 'active',
      title: '原始标题',
      tags: ['投资'],
      contentMarkdown: '原始正文',
      audioPath: null,
      transcript: null,
      publishedAt: null,
      createdAt: '2026-07-06',
      updatedAt: '2026-07-06',
      summary: '原始正文',
      audioLength: null,
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/notes/note-1/edit']}>
        <Routes>
          <Route path="/notes/:id/edit" element={<NoteEditPage />} />
          <Route path="/notes/:id" element={<div>刚刚的笔记详情</div>} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByRole('textbox', { name: '笔记正文' });
    await user.click(screen.getByRole('button', { name: '源格式' }));
    const sourceInput = screen.getByRole('textbox', { name: 'Markdown 源码' });
    await user.clear(sourceInput);
    await user.type(sourceInput, '未保存的正文');
    await user.click(screen.getByRole('heading', { name: '编辑笔记' }));
    expect(sourceInput).toHaveValue('未保存的正文');
    await user.click(screen.getByRole('button', { name: '返回笔记详情' }));

    expect(await screen.findByText('刚刚的笔记详情')).toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/notes/note-1'),
      expect.objectContaining({ method: 'PUT' }),
    );
  });
});
