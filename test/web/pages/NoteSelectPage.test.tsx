import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NoteSelectPanel } from '@/pages/NoteSelectPage';
import { mockFetchResponse, renderWithRouter } from '../test-utils';

describe('NoteSelectPanel', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('uses phrase search while typing and adds semantic retrieval on submit', async () => {
    mockFetchResponse({ total: 0, items: [] });
    const user = userEvent.setup();
    renderWithRouter(
      <NoteSelectPanel
        embedded
        initialSelection={{
          mode: 'notes',
          noteIds: [],
          noteTitles: [],
          tags: [],
          datePreset: 'any',
          sourceTypes: ['user', 'imported'],
        }}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
      { route: '/notes/select' },
    );

    await user.type(screen.getByPlaceholderText('搜索笔记'), '新能源 竞争');
    await waitFor(() => {
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([url]) =>
        String(url).includes('searchType=keyword')
      )).toBe(true);
    });

    await user.click(screen.getByRole('button', { name: '搜索笔记' }));
    await waitFor(() => {
      expect(vi.mocked(globalThis.fetch).mock.calls.some(([url]) =>
        String(url).includes('searchType=all')
      )).toBe(true);
    });
  });
});
