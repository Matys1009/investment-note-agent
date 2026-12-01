import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ScopeSheet } from '@/components/ScopeSheet';
import type { ScopeSelection } from '@/components/InvestmentAssistantSheet';
import { cancelMobileViewportRestore } from '@/utils/mobile-viewport';

const selection: ScopeSelection = {
  mode: 'notes',
  noteIds: [],
  noteTitles: [],
  tags: [],
  datePreset: 'any',
  sourceTypes: ['user', 'imported'],
};

describe('ScopeSheet', () => {
  const originalVisualViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');
  const originalWindowScrollTo = window.scrollTo;

  afterEach(() => {
    cleanup();
    cancelMobileViewportRestore();
    window.scrollTo = originalWindowScrollTo;
    document.documentElement.style.removeProperty('--app-viewport-height');
    document.documentElement.style.removeProperty('--app-viewport-offset-top');
    if (originalVisualViewport) {
      Object.defineProperty(window, 'visualViewport', originalVisualViewport);
    } else {
      Reflect.deleteProperty(window, 'visualViewport');
    }
    vi.restoreAllMocks();
  });

  it('portals the overlay outside its transformed parent container', () => {
    window.scrollTo = vi.fn();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ total: 0, items: [] }),
    } as unknown as Response);

    render(
      <div data-testid="assistant-sheet">
        <ScopeSheet
          open
          selection={selection}
          onChange={vi.fn()}
          onClose={vi.fn()}
        />
      </div>,
    );

    const assistantSheet = screen.getByTestId('assistant-sheet');
    const overlay = document.querySelector('.scope-sheet-overlay');

    expect(overlay).toBeInTheDocument();
    expect(overlay?.parentElement).toBe(document.body);
    expect(assistantSheet).not.toContainElement(overlay as HTMLElement);
  });

  it('uses phrase search while typing and adds semantic retrieval on submit', async () => {
    window.scrollTo = vi.fn();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ total: 0, items: [] }),
    } as unknown as Response);

    render(
      <ScopeSheet
        open
        selection={selection}
        onChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('搜索笔记'), {
      target: { value: '新能源 竞争' },
    });
    await waitFor(() => {
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([url]) =>
        String(url).includes('searchType=keyword')
      )).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: '语义搜索' }));
    await waitFor(() => {
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([url]) =>
        String(url).includes('searchType=all')
      )).toBe(true);
    });
  });

  it('limits topic note selection and search to the current topic and uses fixed topic tags', async () => {
    window.scrollTo = vi.fn();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({
        total: 1,
        items: [{
          id: 'topic-note-1',
          title: '专题内笔记',
          noteType: 'text',
          sourceType: 'user',
          updatedAt: '2026-07-29T10:00:00.000Z',
        }],
      }),
    } as unknown as Response);

    render(
      <ScopeSheet
        open
        selection={selection}
        onChange={vi.fn()}
        onClose={vi.fn()}
        topicId="topic-1"
        topicTags={['AI', '半导体']}
      />,
    );

    expect(await screen.findByText('专题内笔记')).toBeInTheDocument();
    expect(vi.mocked(globalThis.fetch).mock.calls[0]?.[0]).toContain(
      '/topic-research/topic-1/notes?limit=50&offset=0',
    );

    fireEvent.change(screen.getByPlaceholderText('搜索笔记'), {
      target: { value: '设备订单' },
    });
    await waitFor(() => {
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([url]) => (
        String(url).includes('/topic-research/topic-1/notes?')
        && String(url).includes('q=%E8%AE%BE%E5%A4%87%E8%AE%A2%E5%8D%95')
        && String(url).includes('searchType=keyword')
      ))).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: '条件筛选' }));
    const aiTag = screen.getByRole('button', { name: 'AI' });
    const semiconductorTag = screen.getByRole('button', { name: '半导体' });
    expect(aiTag).toHaveClass('active');
    expect(semiconductorTag).toHaveClass('active');
    expect(screen.queryByRole('button', { name: '添加标签' })).not.toBeInTheDocument();

    fireEvent.click(aiTag);
    expect(aiTag).not.toHaveClass('active');
    fireEvent.click(aiTag);
    expect(aiTag).toHaveClass('active');
  });

  it('keeps the nested tag editor inside the visible Safari viewport when its input opens', async () => {
    window.scrollTo = vi.fn();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ total: 0, items: [] }),
    } as unknown as Response);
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

    render(
      <ScopeSheet
        open
        selection={selection}
        onChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(document.body.style.position).toBe('fixed');
    fireEvent.click(screen.getByRole('button', { name: '条件筛选' }));
    fireEvent.click(screen.getByRole('button', { name: '添加标签' }));
    fireEvent.click(screen.getByRole('button', { name: '新增...' }));

    const input = screen.getByPlaceholderText('输入新标签');
    await waitFor(() => expect(input).toHaveFocus());
    expect(document.querySelector('.scope-sheet-overlay')).toHaveClass('has-keyboard-backdrop');
    expect(document.querySelector('.scope-sheet-overlay')).toHaveClass('has-tag-editor');
    expect(document.querySelector('.tag-manage-sheet-overlay')).toHaveClass('has-keyboard-backdrop');
    expect(document.querySelectorAll('.tag-manage-sheet-backdrop')).toHaveLength(1);

    viewport.height = 360;
    viewport.offsetTop = 18;
    viewport.dispatchEvent(new Event('resize'));

    await waitFor(() => {
      expect(document.querySelector('.tag-manage-sheet')).toHaveClass('is-keyboard-open');
      expect(document.querySelector('.tag-manage-sheet')).toHaveStyle({
        height: '348px',
        maxHeight: '348px',
      });
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('360px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('18px');
    });

    fireEvent.blur(input, { relatedTarget: null });

    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('704px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('0px');
      expect(document.querySelector('.tag-manage-sheet')).not.toHaveClass('is-keyboard-open');
    });
  });
});
