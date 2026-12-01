import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  fetchNoteActivity,
  fetchNotesByDate,
  type CalendarNote,
  type NoteActivityResponse,
} from '../api/notes';
import { routes } from '../routes';
import {
  activityDateKey,
  activityLevel,
  beijingToday,
  buildActivityHeatmap,
  currentActivityStreak,
  normalizedActivityDays,
  padDatePart,
} from '../utils/note-activity';
import { buildNotePreview } from '../utils/note-preview';

const DAY_MS = 86_400_000;
const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function monthStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function shiftMonth(date: Date, offset: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));
}

function parseDateKey(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

function formatMonth(date: Date): string {
  return `${date.getUTCFullYear()}-${padDatePart(date.getUTCMonth() + 1)}`;
}

function formatSelectedDate(value: string): string {
  const date = parseDateKey(value);
  return `${padDatePart(date.getUTCMonth() + 1)}月${padDatePart(date.getUTCDate())}日`;
}

function noteActivityLabel(action: CalendarNote['activityAction']): string {
  return action === 'create' ? '新增' : '更新';
}

function formatNoteActivityAt(value: string, action: CalendarNote['activityAction']): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(value)).map((part) => [part.type, part.value]),
  );
  return `${parts.month}月${parts.day}日 ${parts.hour}:${parts.minute}${noteActivityLabel(action)}`;
}

function buildMonthDates(month: Date): Date[] {
  const firstDay = monthStart(month);
  const leadingDays = (firstDay.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(
    firstDay.getUTCFullYear(),
    firstDay.getUTCMonth() + 1,
    0,
  )).getUTCDate();
  const cellCount = Math.ceil((leadingDays + daysInMonth) / 7) * 7;
  const gridStart = new Date(firstDay.getTime() - leadingDays * DAY_MS);

  return Array.from(
    { length: cellCount },
    (_, index) => new Date(gridStart.getTime() + index * DAY_MS),
  );
}

export function CalendarPage() {
  const [searchParams] = useSearchParams();
  const today = useMemo(() => beijingToday(), []);
  const todayKey = useMemo(() => activityDateKey(today), [today]);
  const initialDate = useMemo(() => {
    const requestedDate = searchParams.get('date');
    return requestedDate && DATE_KEY_PATTERN.test(requestedDate) ? requestedDate : todayKey;
  }, [searchParams, todayKey]);
  const [visibleMonth, setVisibleMonth] = useState(() => monthStart(parseDateKey(initialDate)));
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [activity, setActivity] = useState<NoteActivityResponse | null>(null);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [notes, setNotes] = useState<CalendarNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(true);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setActivityLoading(true);
    fetchNoteActivity()
      .then((response) => {
        if (!cancelled) setActivity(response);
      })
      .catch((reason) => {
        if (!cancelled) setActivityError(reason instanceof Error ? reason.message : '加载失败');
      })
      .finally(() => {
        if (!cancelled) setActivityLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setNotesLoading(true);
    setNotesError(null);
    fetchNotesByDate(selectedDate)
      .then((response) => {
        if (!cancelled) setNotes(response.items ?? []);
      })
      .catch((reason) => {
        if (!cancelled) setNotesError(reason instanceof Error ? reason.message : '加载失败');
      })
      .finally(() => {
        if (!cancelled) setNotesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDate]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const days = useMemo(() => normalizedActivityDays(activity?.days), [activity]);
  const activityCounts = useMemo(
    () => new Map(days.map((day) => [day.date, day.count])),
    [days],
  );
  const heatmap = useMemo(() => buildActivityHeatmap(days, today), [days, today]);
  const streak = useMemo(() => currentActivityStreak(days, today), [days, today]);
  const monthDates = useMemo(() => buildMonthDates(visibleMonth), [visibleMonth]);
  const visibleMonthKey = formatMonth(visibleMonth);
  const visibleMonthActivity = useMemo(
    () => days.filter((day) => day.date.startsWith(visibleMonthKey)),
    [days, visibleMonthKey],
  );
  const visibleMonthActivityCount = visibleMonthActivity.reduce((sum, day) => sum + day.count, 0);

  const selectDate = (date: Date) => {
    const nextDate = activityDateKey(date);
    setSelectedDate(nextDate);
    if (date.getUTCMonth() !== visibleMonth.getUTCMonth()
      || date.getUTCFullYear() !== visibleMonth.getUTCFullYear()) {
      setVisibleMonth(monthStart(date));
    }
  };

  return (
    <main className="calendar-page">
      <header className="calendar-page-header">
        <Link className="calendar-back-button" to={routes.notes} aria-label="返回笔记">
          <ArrowLeft size={22} strokeWidth={2.2} />
        </Link>
        <h1>日历</h1>
        <span aria-hidden="true" />
      </header>

      <section className="calendar-overview-card" aria-label="笔记活跃概览">
        <div className="calendar-stats">
          <div>
            <strong>{activityLoading && !activity ? '–' : activity?.total ?? 0}</strong>
            <span>全部笔记</span>
          </div>
          <div>
            <strong>{activityLoading && !activity ? '–' : days.length}</strong>
            <span>累计天数</span>
          </div>
          <div>
            <strong>{activityLoading && !activity ? '–' : streak ?? '–'}</strong>
            <span>连续天数</span>
          </div>
        </div>

        <div className="calendar-activity-heatmap">
          <span className="sr-only">最近十六周笔记活跃热力图，共七行十六列</span>
          <div className="notes-activity-grid">
            {heatmap.cells.map((cell) => (
              <button
                type="button"
                key={cell.key}
                aria-label={`${cell.date}，${cell.count}次活跃`}
                aria-pressed={cell.date === selectedDate}
                className={`notes-activity-cell level-${activityLevel(cell.count)}${cell.isToday ? ' is-today' : ''}`}
                title={`${cell.date}：${cell.count} 次活跃`}
                onClick={() => selectDate(parseDateKey(cell.date))}
              />
            ))}
          </div>
          <div className="notes-activity-month-labels" aria-hidden="true">
            {heatmap.monthLabels.map((month) => (
              <span
                className="notes-activity-month-label"
                key={month.key}
                style={{ left: `${month.position}%` }}
              >
                {month.label}
              </span>
            ))}
          </div>
        </div>

        <div className="calendar-activity-legend" aria-label="热力图颜色说明">
          <i className="level-0" />
          <span>没有记录</span>
          <b aria-hidden="true" />
          <span>较少</span>
          <i className="level-1" />
          <i className="level-2" />
          <i className="level-3" />
          <i className="level-4" />
          <span>较多</span>
        </div>
        {activityError && <p className="calendar-inline-error">活跃数据加载失败</p>}
      </section>

      <section className="calendar-month-card" aria-label={`${visibleMonthKey} 月历`}>
        <div className="calendar-month-header">
          <strong>{visibleMonthKey}</strong>
          <div>
            <button
              type="button"
              aria-label="上个月"
              onClick={() => setVisibleMonth((month) => shiftMonth(month, -1))}
            >
              <ChevronLeft size={22} strokeWidth={2.4} />
            </button>
            <button
              type="button"
              aria-label="下个月"
              onClick={() => setVisibleMonth((month) => shiftMonth(month, 1))}
            >
              <ChevronRight size={22} strokeWidth={2.4} />
            </button>
          </div>
        </div>

        <p className="calendar-month-summary">
          累计{visibleMonthActivity.length}天
          <span aria-hidden="true" />
          {visibleMonthActivityCount}次活跃
        </p>

        <div className="calendar-weekdays" aria-hidden="true">
          {WEEKDAY_LABELS.map((weekday) => <span key={weekday}>{weekday}</span>)}
        </div>
        <div className="calendar-days-grid">
          {monthDates.map((date) => {
            const dateKey = activityDateKey(date);
            const count = activityCounts.get(dateKey) ?? 0;
            const isCurrentMonth = date.getUTCMonth() === visibleMonth.getUTCMonth()
              && date.getUTCFullYear() === visibleMonth.getUTCFullYear();
            return (
              <button
                type="button"
                key={dateKey}
                aria-label={`${dateKey}，${count}次活跃`}
                aria-pressed={dateKey === selectedDate}
                className={`${isCurrentMonth ? '' : 'is-outside-month '}${dateKey === selectedDate ? 'is-selected ' : ''}${dateKey === todayKey ? 'is-today' : ''}`.trim()}
                onClick={() => selectDate(date)}
              >
                <span>{date.getUTCDate()}</span>
                {count > 0 && <i className={`level-${activityLevel(count)}`} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </section>

      <section className="calendar-selected-notes" aria-live="polite">
        <h2>
          {formatSelectedDate(selectedDate)}
          <span aria-hidden="true" />
          {notesLoading ? '加载中' : `${notes.length}条笔记`}
        </h2>

        {notesLoading && (
          <div className="calendar-notes-state">
            <Loader2 className="spin" size={20} />
            <span>加载当天相关笔记中...</span>
          </div>
        )}
        {!notesLoading && notesError && (
          <div className="calendar-notes-state error">当天相关笔记加载失败</div>
        )}
        {!notesLoading && !notesError && notes.length === 0 && (
          <div className="calendar-notes-state">当天暂无笔记活动</div>
        )}
        {!notesLoading && !notesError && notes.length > 0 && (
          <div className="calendar-note-list">
            {notes.map((note) => {
              const content = (
                <>
                  <div className="calendar-note-card-heading">
                    <h3>{note.title}</h3>
                    <span className={`calendar-note-activity-badge ${note.activityAction}`}>
                      {noteActivityLabel(note.activityAction)}
                    </span>
                  </div>
                  <p>{buildNotePreview(note.contentMarkdown, note.summary)}</p>
                  <time dateTime={note.activityAt}>
                    {formatNoteActivityAt(note.activityAt, note.activityAction)}
                  </time>
                </>
              );
              return (
                <article className="calendar-note-card" key={note.id}>
                  {note.noteDeleted ? (
                    <button type="button" onClick={() => setNotice('该笔记已删除')}>
                      {content}
                    </button>
                  ) : (
                    <Link to={`${routes.noteDetail(note.id)}?from=calendar&date=${selectedDate}`}>
                      {content}
                    </Link>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
      {notice && <div className="calendar-notice" role="status">{notice}</div>}
    </main>
  );
}
