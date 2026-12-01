import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NotesSearchPage } from '@/pages/NotesSearchPage';
import { renderWithRouter, mockFetchResponse } from '../test-utils';

describe('NotesSearchPage', () => {
  const originalElementScrollTo = HTMLElement.prototype.scrollTo;

  beforeEach(() => {
    HTMLElement.prototype.scrollTo = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    HTMLElement.prototype.scrollTo = originalElementScrollTo;
  });

  it('starts without hard-coded search history', () => {
    renderWithRouter(<NotesSearchPage />, { route: '/notes/search' });

    expect(screen.queryByText('历史搜索')).not.toBeInTheDocument();
    expect(screen.queryByText('创业板')).not.toBeInTheDocument();
    expect(screen.queryByText('贵金属')).not.toBeInTheDocument();
    expect(screen.queryByText('成交额')).not.toBeInTheDocument();
  });

  it('restores the InvestmentAssistant half sheet without replaying its entrance animation', async () => {
    sessionStorage.setItem('investmentAssistantReturnToChat', '1');

    renderWithRouter(<NotesSearchPage />, { route: '/notes/search' });

    expect(await screen.findByText('Hi，我是您的投资助手。')).toBeInTheDocument();
    expect(document.querySelector('.investment-assistant-sheet')).toHaveClass('is-flow-transition');
    await waitFor(() => expect(sessionStorage.getItem('investmentAssistantReturnToChat')).toBeNull());
  });

  it('stores searches and supports deleting one or clearing all', async () => {
    localStorage.setItem('investment-note-search-history', JSON.stringify(['红利指数', '黄金']));
    const user = userEvent.setup();
    renderWithRouter(<NotesSearchPage />, { route: '/notes/search' });

    await user.click(screen.getByLabelText('删除历史搜索“黄金”'));
    expect(screen.queryByRole('button', { name: '黄金' })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('investment-note-search-history') ?? '[]')).toEqual(['红利指数']);

    await user.click(screen.getByRole('button', { name: '清除全部' }));
    expect(screen.queryByText('历史搜索')).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('investment-note-search-history') ?? '[]')).toEqual([]);
  });

  it('adds a submitted search to history', async () => {
    mockFetchResponse({ total: 0, items: [] });
    const user = userEvent.setup();
    renderWithRouter(<NotesSearchPage />, { route: '/notes/search' });

    const input = screen.getByPlaceholderText('请输入笔记名称');
    await user.type(input, '红利低波');
    await user.click(screen.getByLabelText('搜索笔记'));
    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem('investment-note-search-history') ?? '[]')).toEqual(['红利低波']);
    });

    await user.clear(input);
    expect(screen.getByRole('button', { name: '红利低波' })).toBeInTheDocument();
  });

  it('does not add a debounced automatic search to history', async () => {
    mockFetchResponse({ total: 0, items: [] });
    const user = userEvent.setup();
    renderWithRouter(<NotesSearchPage />, { route: '/notes/search' });

    await user.type(screen.getByPlaceholderText('请输入笔记名称'), '红利低波');
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalled();
    }, { timeout: 2000 });

    const automaticSearchUrl = String(vi.mocked(globalThis.fetch).mock.calls.at(-1)?.[0]);
    expect(automaticSearchUrl).toContain('searchType=keyword');
    expect(localStorage.getItem('investment-note-search-history')).toBeNull();
  });

  it('adds semantic retrieval after the search button is clicked', async () => {
    mockFetchResponse({
      total: 99,
      items: [
        {
          id: '1',
          noteType: 'text',
          sourceType: 'user',
          sourceName: null,
          status: 'active',
          title: '搜索结果',
          tags: [],
          contentMarkdown: 'content',
          audioPath: null,
          transcript: null,
          publishedAt: null,
          createdAt: '2026-07-06',
          updatedAt: '2026-07-06',
          summary: 'summary',
          audioLength: null,
          matchType: 'keyword',
          score: 0,
          matchedChunkCount: 1,
        },
        {
          id: '2',
          noteType: 'text',
          sourceType: 'user',
          sourceName: null,
          status: 'active',
          title: '语义结果',
          tags: [],
          contentMarkdown: 'semantic content',
          audioPath: null,
          transcript: null,
          publishedAt: null,
          createdAt: '2026-07-06',
          updatedAt: '2026-07-06',
          summary: 'semantic summary',
          audioLength: null,
          matchType: 'semantic',
          score: 0.1,
          matchedChunkCount: 1,
        },
      ],
    });

    const user = userEvent.setup();
    renderWithRouter(<NotesSearchPage />, { route: '/notes/search' });

    await user.type(screen.getByPlaceholderText('请输入笔记名称'), '搜索');
    await user.click(screen.getByLabelText('搜索笔记'));

    await waitFor(() => {
      expect(screen.getByText('搜索结果')).toBeInTheDocument();
    });
    const submittedSearchUrl = String(vi.mocked(globalThis.fetch).mock.calls.at(-1)?.[0]);
    expect(submittedSearchUrl).toContain('searchType=all');
    expect(screen.getByText('语义结果')).toBeInTheDocument();
    expect(screen.getByText('搜索相关（2）')).toBeInTheDocument();
    expect(screen.queryByText(/关键词匹配/)).not.toBeInTheDocument();
    expect(screen.queryByText(/语义匹配/)).not.toBeInTheDocument();
  });

  it('searches only within the active topic and uses the topic research assistant entry', async () => {
    const topic = {
      id: 'topic-1',
      name: '创新药出海研究',
      tags: ['创新药'],
      createdAt: '',
      updatedAt: '',
    };
    const searchResult = {
      total: 1,
      items: [{
        id: 'topic-note-1',
        noteType: 'text',
        sourceType: 'user',
        sourceName: null,
        status: 'active',
        title: '授权交易跟踪',
        tags: ['创新药'],
        contentMarkdown: 'License-out 交易',
        audioPath: null,
        transcript: null,
        publishedAt: null,
        createdAt: '2026-08-03',
        updatedAt: '2026-08-03',
        summary: 'License-out 交易',
        audioLength: null,
        matchType: 'keyword',
        score: 0,
        matchedChunkCount: 1,
      }],
    };
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.includes('/topic-research/topic-1/notes?') ? searchResult : topic;
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(body),
        text: () => Promise.resolve(JSON.stringify(body)),
      } as Response);
    });

    const user = userEvent.setup();
    renderWithRouter(<NotesSearchPage />, { route: '/notes/search?topicId=topic-1' });

    const input = await screen.findByPlaceholderText('搜索「创新药出海研究」');
    expect(screen.getByRole('link', { name: '返回' })).toHaveAttribute('href', '/notes?topicId=topic-1');
    await user.type(input, '授权交易');

    expect(await screen.findByText('授权交易跟踪', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(String(vi.mocked(globalThis.fetch).mock.calls.at(-1)?.[0]))
      .toContain('/topic-research/topic-1/notes?');
    expect(screen.getByText(/用专题研究助手问一问/)).toBeInTheDocument();
  });
});
