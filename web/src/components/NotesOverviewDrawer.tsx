import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpenText,
  CalendarDays,
  ChevronRight,
  History,
  Loader2,
} from 'lucide-react';
import investmentAssistantAvatar from '../assets/investment-assistant-avatar.png';
import { fetchNoteActivity, type NoteActivityResponse } from '../api/notes';
import { routes } from '../routes';
import {
  activityLevel,
  beijingToday,
  buildActivityHeatmap,
  currentActivityStreak,
  normalizedActivityDays,
} from '../utils/note-activity';
import { usePageScrollLock } from '../utils/page-scroll-lock';

interface NotesOverviewDrawerProps {
  open: boolean;
  fallbackTotal: number;
  onClose: () => void;
}

export function NotesMenuIcon() {
  return (
    <svg className="notes-menu-icon" viewBox="0 0 28 24" aria-hidden="true">
      <path d="M4 5.5h20M4 12h20M10 18.5h14" />
    </svg>
  );
}

export function NotesOverviewDrawer({ open, fallbackTotal, onClose }: NotesOverviewDrawerProps) {
  const [activity, setActivity] = useState<NoteActivityResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  usePageScrollLock(open);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchNoteActivity()
      .then((response) => {
        if (!cancelled) setActivity(response);
      })
      .catch((reason) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : '加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  const today = useMemo(() => beijingToday(), [open]);
  const days = useMemo(() => normalizedActivityDays(activity?.days), [activity]);
  const heatmap = useMemo(() => buildActivityHeatmap(days, today), [days, today]);
  const streak = useMemo(() => currentActivityStreak(days, today), [days, today]);
  const total = Number.isFinite(activity?.total) ? Number(activity?.total) : fallbackTotal;

  if (!open) return null;

  return (
    <div className="notes-overview-overlay">
      <div className="notes-overview-shell">
        <button
          className="notes-overview-backdrop"
          type="button"
          aria-label="关闭概览菜单"
          onClick={onClose}
        />
        <aside
          id="notes-overview-drawer"
          className="notes-overview-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="笔记概览"
        >
          <div className="notes-overview-profile">
            <img className="notes-overview-avatar" src={investmentAssistantAvatar} alt="" aria-hidden="true" />
            <span className="notes-overview-name">投资助手</span>
          </div>

          <section className="notes-overview-stats" aria-label="笔记统计">
            <div>
              <strong>{total}</strong>
              <span>全部笔记</span>
            </div>
            <div>
              <strong>{loading && !activity ? '–' : days.length}</strong>
              <span>累计天数</span>
            </div>
            <div>
              <strong>{loading && !activity ? '–' : streak ?? '–'}</strong>
              <span>连续天数</span>
            </div>
          </section>

          <section className="notes-activity-section" aria-label="笔记活跃热力图">
            <span className="sr-only">热力图按周一到周日排列，共七行十六列</span>
            <div className="notes-activity-months">
              <div className="notes-activity-grid">
                {heatmap.cells.map((cell) => (
                  <Link
                    key={cell.key}
                    to={`${routes.noteCalendar}?date=${cell.date}`}
                    aria-label={`${cell.date}，${cell.count}次活跃`}
                    className={`notes-activity-cell level-${activityLevel(cell.count)}${cell.isToday ? ' is-today' : ''}`}
                    title={`${cell.date}：${cell.count} 次活跃`}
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
            {loading && <Loader2 className="notes-overview-loader spin" size={18} aria-label="加载统计中" />}
            {error && <p className="notes-overview-error">统计数据加载失败</p>}
          </section>

          <nav className="notes-overview-nav" aria-label="概览功能">
            <Link className="notes-overview-nav-item" to={routes.noteCalendar}>
              <span className="notes-overview-nav-icon calendar">
                <CalendarDays size={22} strokeWidth={2.2} />
              </span>
              <span>日历</span>
              <ChevronRight size={20} strokeWidth={2.2} />
            </Link>
            <Link className="notes-overview-nav-item" to={routes.noteMemory}>
              <span className="notes-overview-nav-icon memory">
                <BookOpenText size={22} strokeWidth={2.2} />
              </span>
              <span>记忆</span>
              <ChevronRight size={20} strokeWidth={2.2} />
            </Link>
            <Link className="notes-overview-nav-item" to={routes.noteTimeline}>
              <span className="notes-overview-nav-icon timeline">
                <History size={22} strokeWidth={2.2} />
              </span>
              <span>用户足迹</span>
              <ChevronRight size={20} strokeWidth={2.2} />
            </Link>
          </nav>
        </aside>
      </div>
    </div>
  );
}
