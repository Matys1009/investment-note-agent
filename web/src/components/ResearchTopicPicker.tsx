import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, RotateCw } from 'lucide-react';
import { listResearchTopics, type ResearchTopic } from '../api/research-topics';

interface ResearchTopicPickerProps {
  ariaLabel: string;
  selectedTopic?: ResearchTopic | null;
  placeholder?: string;
  onSelect: (topic: ResearchTopic) => void;
}

export function ResearchTopicPicker({
  ariaLabel,
  selectedTopic,
  placeholder = '选择研究专题',
  onSelect,
}: ResearchTopicPickerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const requestVersionRef = useRef(0);
  const [open, setOpen] = useState(false);
  const [topics, setTopics] = useState<ResearchTopic[]>(selectedTopic ? [selectedTopic] : []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTopics = useCallback(async () => {
    const requestVersion = ++requestVersionRef.current;
    setLoading(true);
    setError(null);
    try {
      const result = await listResearchTopics();
      if (requestVersion !== requestVersionRef.current) return;
      setTopics(selectedTopic && !result.items.some((topic) => topic.id === selectedTopic.id)
        ? [selectedTopic, ...result.items]
        : result.items);
    } catch (reason) {
      if (requestVersion !== requestVersionRef.current) return;
      setError(reason instanceof Error ? reason.message : '专题加载失败');
    } finally {
      if (requestVersion === requestVersionRef.current) setLoading(false);
    }
  }, [selectedTopic]);

  useEffect(() => {
    void loadTopics();
  }, [loadTopics]);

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

  const toggleOpen = () => {
    setOpen((current) => {
      const next = !current;
      if (next) void loadTopics();
      return next;
    });
  };

  return (
    <div ref={rootRef} className={`research-topic-picker${open ? ' open' : ''}`}>
      <button
        className="research-topic-picker-trigger"
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggleOpen}
      >
        <span>{selectedTopic?.name ?? placeholder}</span>
        <ChevronDown size={17} strokeWidth={2.5} aria-hidden="true" />
      </button>

      {open && (
        <div className="research-topic-picker-panel" role="listbox" aria-label={ariaLabel}>
          {loading && topics.length === 0 && (
            <div className="research-topic-picker-state"><Loader2 className="spin" size={17} />正在加载…</div>
          )}
          {!loading && error && (
            <button className="research-topic-picker-state retry" type="button" onClick={() => void loadTopics()}>
              <RotateCw size={16} />加载失败，点击重试
            </button>
          )}
          {!error && topics.map((topic) => {
            const selected = topic.id === selectedTopic?.id;
            return (
              <button
                key={topic.id}
                className={`research-topic-picker-option${selected ? ' selected' : ''}`}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  setOpen(false);
                  if (!selected) onSelect(topic);
                }}
              >
                <span className="research-topic-picker-option-copy">
                  <strong>{topic.name}</strong>
                  <small>{topic.tags.length > 0 ? topic.tags.join(' · ') : '暂无标签'}</small>
                </span>
                {selected && <Check size={17} strokeWidth={2.6} aria-hidden="true" />}
              </button>
            );
          })}
          {!loading && !error && topics.length === 0 && (
            <div className="research-topic-picker-state">暂无研究专题</div>
          )}
        </div>
      )}
    </div>
  );
}
