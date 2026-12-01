import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { ChatSessionSummary } from '../api/chat';

export type AssistantHistoryFilterValue = 'all' | 'general' | 'topics' | `topic:${string}`;

interface AssistantHistoryFilterProps {
  sessions: ChatSessionSummary[];
  value: AssistantHistoryFilterValue;
  onChange: (value: AssistantHistoryFilterValue) => void;
}

export function filterAssistantHistory(
  sessions: ChatSessionSummary[],
  filter: AssistantHistoryFilterValue,
): ChatSessionSummary[] {
  if (filter === 'general') return sessions.filter((session) => !session.topicId);
  if (filter === 'topics') return sessions.filter((session) => Boolean(session.topicId));
  if (filter.startsWith('topic:')) {
    const topicId = filter.slice('topic:'.length);
    return sessions.filter((session) => session.topicId === topicId);
  }
  return sessions;
}

export function AssistantHistoryFilter({ sessions, value, onChange }: AssistantHistoryFilterProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const topics = Array.from(
    sessions.reduce((result, session) => {
      if (session.topicId && session.topicName) result.set(session.topicId, session.topicName);
      return result;
    }, new Map<string, string>()),
  ).sort((a, b) => a[1].localeCompare(b[1], 'zh-CN'));
  const options: Array<{ value: AssistantHistoryFilterValue; label: string }> = [
    { value: 'all', label: '全部会话' },
    { value: 'general', label: '投资助手问答' },
    { value: 'topics', label: '专题研究助手' },
  ];
  const selectedLabel = options.find((option) => option.value === value)?.label
    ?? topics.find(([topicId]) => value === `topic:${topicId}`)?.[1]
    ?? '全部会话';

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const selectFilter = (nextValue: AssistantHistoryFilterValue) => {
    onChange(nextValue);
    setOpen(false);
  };

  return (
    <div className={`assistant-history-filter${open ? ' open' : ''}`} ref={rootRef}>
      <button
        className="assistant-history-filter-trigger"
        type="button"
        aria-label={`筛选历史会话，当前${selectedLabel}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{selectedLabel}</span>
        <ChevronDown size={16} strokeWidth={2.2} aria-hidden="true" />
      </button>

      {open && (
        <div className="assistant-history-filter-menu" role="listbox" aria-label="历史会话筛选选项">
          <div className="assistant-history-filter-options">
            {options.map((option) => {
              const selected = value === option.value;
              return (
                <button
                  key={option.value}
                  className={`assistant-history-filter-option${selected ? ' selected' : ''}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => selectFilter(option.value)}
                >
                  <span>{option.label}</span>
                  {selected && <Check size={16} strokeWidth={2.5} aria-hidden="true" />}
                </button>
              );
            })}
          </div>

          {topics.length > 0 && (
            <div className="assistant-history-filter-topics">
              <div className="assistant-history-filter-section-label">指定专题</div>
              {topics.map(([topicId, topicName]) => {
                const topicValue = `topic:${topicId}` as const;
                const selected = value === topicValue;
                return (
                  <button
                    key={topicId}
                    className={`assistant-history-filter-option topic${selected ? ' selected' : ''}`}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    title={topicName}
                    onClick={() => selectFilter(topicValue)}
                  >
                    <span>{topicName}</span>
                    {selected && <Check size={16} strokeWidth={2.5} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
