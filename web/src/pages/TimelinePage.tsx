import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import {
  fetchNote,
  fetchNoteTimeline,
  type NoteTimelineAction,
  type NoteTimelineItem,
} from '../api/notes';
import {
  MemoryDatePickerSheet,
  type MemoryMonthSelection,
} from '../components/MemoryDatePickerSheet';
import { routes } from '../routes';

const TIMELINE_MONTH_LIMIT = 500;

function subtractCalendarMonth(value: Date): Date {
  const result = new Date(value);
  const day = result.getDate();
  result.setDate(1);
  result.setMonth(result.getMonth() - 1);
  const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(day, lastDay));
  return result;
}

function beijingMonthRange(selection: MemoryMonthSelection): { from: Date; before: Date } {
  const month = String(selection.month).padStart(2, '0');
  const nextYear = selection.month === 12 ? selection.year + 1 : selection.year;
  const nextMonth = selection.month === 12 ? 1 : selection.month + 1;
  return {
    from: new Date(`${selection.year}-${month}-01T00:00:00+08:00`),
    before: new Date(`${nextYear}-${String(nextMonth).padStart(2, '0')}-01T00:00:00+08:00`),
  };
}

function beijingParts(value: string): Record<string, string> {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return {};
  return Object.fromEntries(new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date).map((part) => [part.type, part.value]));
}

function groupTimeline(items: NoteTimelineItem[]) {
  const groups = new Map<string, { label: string; items: NoteTimelineItem[] }>();
  for (const item of items) {
    const parts = beijingParts(item.occurredAt);
    const key = parts.year && parts.month && parts.day
      ? `${parts.year}-${parts.month}-${parts.day}`
      : item.occurredAt.slice(0, 10);
    const label = parts.month && parts.day
      ? `${Number(parts.month)}月${Number(parts.day)}日`
      : key;
    const group = groups.get(key) ?? { label, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return Array.from(groups.entries()).map(([key, group]) => ({ key, ...group }));
}

function isTimelineItemInMonth(
  item: NoteTimelineItem,
  selection: MemoryMonthSelection,
): boolean {
  const parts = beijingParts(item.occurredAt);
  return Number(parts.year) === selection.year && Number(parts.month) === selection.month;
}

function actionCopy(action: NoteTimelineAction) {
  if (action === 'create') return { badge: '新增', sentence: '创建了笔记', className: 'create' };
  if (action === 'update') return { badge: '编辑', sentence: '编辑了笔记', className: 'update' };
  return { badge: '删除', sentence: '删除了笔记', className: 'delete' };
}

export function TimelinePage() {
  const navigate = useNavigate();
  const [timeline, setTimeline] = useState<NoteTimelineItem[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<MemoryMonthSelection | null>(null);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [oldestBoundary, setOldestBoundary] = useState<Date | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const loadMoreInFlightRef = useRef(false);
  const loadPreviousMonthRef = useRef<() => void>(() => undefined);
  const scrollSessionActiveRef = useRef(false);
  const scrollSessionTriggeredRef = useRef(false);
  const scrollIdleTimerRef = useRef<number | null>(null);
  const requestVersionRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const requestVersion = ++requestVersionRef.current;
    const recentBefore = new Date();
    const range = selectedMonth
      ? beijingMonthRange(selectedMonth)
      : { from: subtractCalendarMonth(recentBefore), before: recentBefore };
    const { from, before } = range;
    loadMoreInFlightRef.current = false;
    scrollSessionActiveRef.current = false;
    scrollSessionTriggeredRef.current = false;
    setLoading(true);
    setLoadingMore(false);
    setTimelineError(null);
    setLoadMoreError(null);
    setTimeline([]);
    setOldestBoundary(null);
    setHasMore(false);
    fetchNoteTimeline('all', {
      from: from.toISOString(),
      before: before.toISOString(),
      limit: TIMELINE_MONTH_LIMIT,
    })
      .then((response) => {
        if (cancelled || requestVersion !== requestVersionRef.current) return;
        setTimeline(response.items);
        setOldestBoundary(from);
        setHasMore(selectedMonth ? false : (response.hasMore ?? response.items.length > 0));
      })
      .catch(() => {
        if (!cancelled && requestVersion === requestVersionRef.current) {
          setTimelineError('时间线加载失败，请稍后重试');
        }
      })
      .finally(() => {
        if (!cancelled && requestVersion === requestVersionRef.current) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedMonth]);

  const loadPreviousMonth = useCallback(() => {
    if (loading || loadingMore || loadMoreInFlightRef.current || !hasMore || !oldestBoundary) return;

    const requestVersion = requestVersionRef.current;
    const before = oldestBoundary;
    const from = subtractCalendarMonth(before);
    loadMoreInFlightRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    fetchNoteTimeline('all', {
      from: from.toISOString(),
      before: before.toISOString(),
      limit: TIMELINE_MONTH_LIMIT,
    })
      .then((response) => {
        if (requestVersion !== requestVersionRef.current) return;
        setTimeline((items) => {
          const existingIds = new Set(items.map((item) => item.id));
          return [...items, ...response.items.filter((item) => !existingIds.has(item.id))];
        });
        setOldestBoundary(from);
        setHasMore(response.hasMore ?? response.items.length > 0);
      })
      .catch(() => {
        if (requestVersion === requestVersionRef.current) {
          setLoadMoreError('前一个月加载失败，请重试');
        }
      })
      .finally(() => {
        if (requestVersion === requestVersionRef.current) {
          loadMoreInFlightRef.current = false;
          setLoadingMore(false);
        }
      });
  }, [hasMore, loading, loadingMore, oldestBoundary]);
  loadPreviousMonthRef.current = loadPreviousMonth;

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || loading || !hasMore || timelineError) return;

    const handleScroll = () => {
      if (!scrollSessionActiveRef.current) {
        scrollSessionActiveRef.current = true;
        scrollSessionTriggeredRef.current = false;
      }
      if (scrollIdleTimerRef.current !== null) window.clearTimeout(scrollIdleTimerRef.current);
      scrollIdleTimerRef.current = window.setTimeout(() => {
        scrollSessionActiveRef.current = false;
      }, 240);

      if (
        !scrollSessionTriggeredRef.current
        && target.getBoundingClientRect().bottom <= window.innerHeight + 1
      ) {
        scrollSessionTriggeredRef.current = true;
        loadPreviousMonthRef.current();
      }
    };
    const handleScrollEnd = () => {
      scrollSessionActiveRef.current = false;
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('scrollend', handleScrollEnd, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('scrollend', handleScrollEnd);
      if (scrollIdleTimerRef.current !== null) window.clearTimeout(scrollIdleTimerRef.current);
    };
  }, [hasMore, loading, timelineError]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const visibleTimeline = useMemo(() => (
    selectedMonth
      ? timeline.filter((item) => isTimelineItemInMonth(item, selectedMonth))
      : timeline
  ), [selectedMonth, timeline]);
  const groups = useMemo(() => groupTimeline(visibleTimeline), [visibleTimeline]);

  const openTimelineItem = async (item: NoteTimelineItem) => {
    if (item.noteDeleted || item.action === 'delete') {
      setNotice('该笔记已删除，无法查看');
      return;
    }

    setOpeningId(item.id);
    try {
      await fetchNote(item.noteId);
      navigate(`${routes.noteDetail(item.noteId)}?from=timeline`);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      setNotice(message.startsWith('404:')
        ? '该笔记已删除，无法查看'
        : '笔记加载失败，请稍后重试');
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <main className="memory-page timeline-page">
      <header className="memory-page-header">
        <Link className="memory-back-button" to={routes.notes} aria-label="返回笔记列表">
          <ChevronLeft size={25} strokeWidth={2.5} />
        </Link>
        <h1>时间线</h1>
        <span />
      </header>

      <section className="memory-timeline-card timeline-page-card" aria-labelledby="timeline-record-title">
        <div className="memory-timeline-heading">
          <div>
            <CalendarClock size={21} strokeWidth={2.3} aria-hidden="true" />
            <h2 id="timeline-record-title">笔记操作记录</h2>
          </div>
          <button
            type="button"
            className="memory-timeline-filter"
            onClick={() => setDatePickerOpen(true)}
            aria-haspopup="dialog"
          >
            <span>{selectedMonth ? `${selectedMonth.year}年${selectedMonth.month}月` : '全部'}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        </div>

        {loading && (
          <div className="memory-timeline-state">
            <Loader2 className="spin" size={22} />
            <span>加载中...</span>
          </div>
        )}
        {!loading && timelineError && <p className="memory-timeline-state error">{timelineError}</p>}
        {!loading && !timelineError && groups.length === 0 && (
          <p className="memory-timeline-state">
            {hasMore ? '最近一个月还没有笔记事件' : '还没有笔记事件'}
          </p>
        )}
        {!loading && !timelineError && groups.map((group) => (
          <div className="memory-timeline-group" key={group.key}>
            <h3>{group.label}</h3>
            <div>
              {group.items.map((item) => {
                const copy = actionCopy(item.action);
                const time = beijingParts(item.occurredAt);
                return (
                  <button
                    type="button"
                    className="memory-timeline-event"
                    key={item.id}
                    onClick={() => void openTimelineItem(item)}
                    disabled={openingId === item.id}
                    aria-label={`${copy.sentence}《${item.noteTitle}》`}
                  >
                    <time>{time.hour && time.minute ? `${time.hour}:${time.minute}` : '--:--'}</time>
                    <span className={`memory-event-badge ${copy.className}`}>{copy.badge}</span>
                    <span className="memory-event-copy">
                      {copy.sentence} <strong>「{item.noteTitle}」</strong>
                    </span>
                    {openingId === item.id
                      ? <Loader2 className="spin" size={17} />
                      : <ChevronRight size={18} />}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {!loading && !timelineError && hasMore && (
          <div
            className={`memory-timeline-load-more${loadMoreError ? ' error' : ''}`}
            ref={loadMoreRef}
            aria-live="polite"
          >
            {loadingMore && <Loader2 className="spin" size={19} />}
            <span>
              {loadMoreError || (loadingMore ? '正在加载前一个月...' : '下拉到底加载前一个月')}
            </span>
            {loadMoreError && <button type="button" onClick={loadPreviousMonth}>重试</button>}
          </div>
        )}
        {!loading && !timelineError && !hasMore && groups.length > 0 && (
          <p className="memory-timeline-end">已经到底了</p>
        )}
      </section>

      {notice && <div className="memory-notice" role="status">{notice}</div>}
      <MemoryDatePickerSheet
        open={datePickerOpen}
        selection={selectedMonth}
        onClose={() => setDatePickerOpen(false)}
        onViewAll={() => {
          setSelectedMonth(null);
          setDatePickerOpen(false);
        }}
        onConfirm={(selection) => {
          setSelectedMonth(selection);
          setDatePickerOpen(false);
        }}
      />
    </main>
  );
}
