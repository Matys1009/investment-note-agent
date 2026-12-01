import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CalendarPage } from '../../../web/src/pages/CalendarPage';
import { activityDateKey, beijingToday, padDatePart } from '../../../web/src/utils/note-activity';
import { renderWithRouter } from '../test-utils';

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  } as Response;
}

describe('CalendarPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders a 7 by 16 heatmap and loads notes for the selected date', async () => {
    const today = beijingToday();
    const todayKey = activityDateKey(today);
    const selectedDate = `${today.getUTCFullYear()}-${padDatePart(today.getUTCMonth() + 1)}-01`;
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/notes/activity')) {
        return Promise.resolve(jsonResponse({
          total: 5,
          days: [{ date: selectedDate, count: 4 }],
        }));
      }
      if (url.includes(`/notes/by-date?date=${selectedDate}`)) {
        return Promise.resolve(jsonResponse({
          total: 2,
          voiceTotal: 0,
          textTotal: 2,
          items: [
            {
              id: 'calendar-note',
              noteType: 'text',
              sourceType: 'user',
              sourceName: null,
              status: 'active',
              title: '日历当天笔记',
              tags: [],
              contentMarkdown: '当天新增的正文内容',
              audioPath: null,
              transcript: null,
              publishedAt: selectedDate,
              createdAt: `${selectedDate}T09:00:00+08:00`,
              updatedAt: `${selectedDate}T10:00:00+08:00`,
              summary: '当天新增的正文内容',
              audioLength: null,
              activityAction: 'create',
              activityAt: `${selectedDate}T09:00:00+08:00`,
            },
            {
              id: 'updated-note',
              noteType: 'text',
              sourceType: 'user',
              sourceName: null,
              status: 'active',
              title: '当天更新的旧笔记',
              tags: [],
              contentMarkdown: '当天更新后的正文内容',
              audioPath: null,
              transcript: null,
              publishedAt: null,
              createdAt: '2026-06-01T09:00:00+08:00',
              updatedAt: `${selectedDate}T11:00:00+08:00`,
              summary: '当天更新后的正文内容',
              audioLength: null,
              activityAction: 'update',
              activityAt: `${selectedDate}T11:00:00+08:00`,
            },
          ],
        }));
      }
      if (url.includes(`/notes/by-date?date=${todayKey}`)) {
        return Promise.resolve(jsonResponse({
          total: 0,
          voiceTotal: 0,
          textTotal: 0,
          items: [],
        }));
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });

    const { container } = renderWithRouter(<CalendarPage />, { route: '/calendar' });

    expect(container.querySelectorAll('.calendar-activity-heatmap .notes-activity-cell')).toHaveLength(112);

    const monthGrid = container.querySelector('.calendar-days-grid');
    expect(monthGrid).not.toBeNull();
    const selectedDayButton = await within(monthGrid as HTMLElement).findByRole('button', {
      name: `${selectedDate}，4次活跃`,
    });
    expect(selectedDayButton.querySelector('i')).toHaveClass('level-2');

    fireEvent.click(selectedDayButton);

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining(`/notes/by-date?date=${selectedDate}`),
        expect.any(Object),
      );
    });
    expect(await screen.findByText('日历当天笔记')).toBeInTheDocument();
    expect(screen.getByText('当天更新的旧笔记')).toBeInTheDocument();
    expect(screen.getByText('当天新增的正文内容')).toBeInTheDocument();
    expect(screen.getByText('当天更新后的正文内容')).toBeInTheDocument();
    expect(screen.getByText('新增')).toHaveClass('calendar-note-activity-badge', 'create');
    expect(screen.getByText('更新')).toHaveClass('calendar-note-activity-badge', 'update');
    expect(screen.getByRole('link', { name: /日历当天笔记/ })).toHaveAttribute(
      'href',
      `/notes/calendar-note?from=calendar&date=${selectedDate}`,
    );
  });

  it('does not show notes whose only activity on the selected date is deletion', async () => {
    const selectedDate = '2026-07-14';
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/notes/activity')) {
        return Promise.resolve(jsonResponse({
          total: 0,
          days: [{ date: selectedDate, count: 1 }],
        }));
      }
      if (url.includes(`/notes/by-date?date=${selectedDate}`)) {
        return Promise.resolve(jsonResponse({
          total: 0,
          voiceTotal: 0,
          textTotal: 0,
          items: [],
        }));
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });

    renderWithRouter(<CalendarPage />, { route: `/calendar?date=${selectedDate}` });

    expect(await screen.findByText('当天暂无笔记活动')).toBeInTheDocument();
    expect(screen.queryByText('已删除的日历笔记')).not.toBeInTheDocument();
  });

  it('selects the date provided in the calendar URL', async () => {
    const selectedDate = '2026-07-14';
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/notes/activity')) {
        return Promise.resolve(jsonResponse({ total: 0, days: [] }));
      }
      if (url.includes(`/notes/by-date?date=${selectedDate}`)) {
        return Promise.resolve(jsonResponse({
          total: 0,
          voiceTotal: 0,
          textTotal: 0,
          items: [],
        }));
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });

    const { container } = renderWithRouter(
      <CalendarPage />,
      { route: `/calendar?date=${selectedDate}` },
    );

    const monthGrid = container.querySelector('.calendar-days-grid');
    expect(monthGrid).not.toBeNull();
    expect(await within(monthGrid as HTMLElement).findByRole('button', {
      name: `${selectedDate}，0次活跃`,
      pressed: true,
    })).toBeInTheDocument();
    expect(container.querySelector('.calendar-selected-notes h2')).toHaveTextContent('07月14日');
  });
});
