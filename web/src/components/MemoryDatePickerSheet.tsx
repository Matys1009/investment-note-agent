import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { usePageScrollLock } from '../utils/page-scroll-lock';

export interface MemoryMonthSelection {
  year: number;
  month: number;
}

interface MemoryDatePickerSheetProps {
  open: boolean;
  selection: MemoryMonthSelection | null;
  onConfirm: (selection: MemoryMonthSelection) => void;
  onViewAll: () => void;
  onClose: () => void;
}

interface WheelColumnProps {
  ariaLabel: string;
  values: number[];
  value: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}

const WHEEL_ITEM_HEIGHT = 48;
const WHEEL_REPEAT_COUNT = 7;
const WHEEL_MIDDLE_REPEAT = Math.floor(WHEEL_REPEAT_COUNT / 2);

function currentBeijingMonth(): MemoryMonthSelection {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
  };
}

function WheelColumn({ ariaLabel, values, value, format, onChange }: WheelColumnProps) {
  const initialValueIndex = Math.max(values.indexOf(value), 0);
  const initialIndexRef = useRef(WHEEL_MIDDLE_REPEAT * values.length + initialValueIndex);
  const [activeIndex, setActiveIndex] = useState(initialIndexRef.current);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const repeatedValues = Array.from(
    { length: values.length * WHEEL_REPEAT_COUNT },
    (_, index) => values[index % values.length],
  );

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = initialIndexRef.current * WHEEL_ITEM_HEIGHT;
  }, []);

  useEffect(() => () => {
    if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
  }, []);

  const selectIndex = (index: number) => {
    const normalizedIndex = Math.max(0, Math.min(index, repeatedValues.length - 1));
    setActiveIndex(normalizedIndex);
    onChange(repeatedValues[normalizedIndex]);
  };

  const settleLoop = (index: number) => {
    const repeat = Math.floor(index / values.length);
    if (repeat > 1 && repeat < WHEEL_REPEAT_COUNT - 2) return;
    const centeredIndex = WHEEL_MIDDLE_REPEAT * values.length + (index % values.length);
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = centeredIndex * WHEEL_ITEM_HEIGHT;
    setActiveIndex(centeredIndex);
  };

  const handleScroll = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const nextIndex = Math.round(scroller.scrollTop / WHEEL_ITEM_HEIGHT);
    if (nextIndex !== activeIndex) selectIndex(nextIndex);
    if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
    settleTimerRef.current = window.setTimeout(() => settleLoop(nextIndex), 120);
  };

  return (
    <div
      className="memory-date-wheel"
      ref={scrollerRef}
      role="listbox"
      aria-label={ariaLabel}
      onScroll={handleScroll}
    >
      {repeatedValues.map((item, index) => {
        const distance = Math.min(Math.abs(index - activeIndex), 3);
        return (
          <button
            type="button"
            role="option"
            aria-selected={index === activeIndex}
            className={`memory-date-wheel-item distance-${distance}${index === activeIndex ? ' is-selected' : ''}`}
            data-value={item}
            key={`${item}-${index}`}
            onClick={() => {
              const scroller = scrollerRef.current;
              if (scroller) scroller.scrollTop = index * WHEEL_ITEM_HEIGHT;
              selectIndex(index);
            }}
          >
            {format(item)}
          </button>
        );
      })}
    </div>
  );
}

export function MemoryDatePickerSheet({
  open,
  selection,
  onConfirm,
  onViewAll,
  onClose,
}: MemoryDatePickerSheetProps) {
  const [draft, setDraft] = useState<MemoryMonthSelection>(() => selection ?? currentBeijingMonth());
  usePageScrollLock(open);

  if (!open) return null;

  const handleClose = () => {
    setDraft(selection ?? currentBeijingMonth());
    onClose();
  };

  const handleViewAll = () => {
    setDraft(currentBeijingMonth());
    onViewAll();
  };

  const currentYear = currentBeijingMonth().year;
  const years = Array.from({ length: 201 }, (_, index) => currentYear - 100 + index);
  const months = Array.from({ length: 12 }, (_, index) => index + 1);

  return createPortal(
    <div className="memory-date-picker-overlay" onClick={handleClose}>
      <section
        className="memory-date-picker-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="memory-date-picker-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="memory-date-picker-header">
          <h3 id="memory-date-picker-title">选择日期</h3>
          <button type="button" onClick={handleClose} aria-label="关闭日期选择">
            <X size={22} strokeWidth={2.3} />
          </button>
        </header>

        <div className="memory-date-picker-wheels">
          <WheelColumn
            ariaLabel="选择年份"
            values={years}
            value={draft.year}
            format={(year) => `${year}年`}
            onChange={(year) => setDraft((current) => ({ ...current, year }))}
          />
          <WheelColumn
            ariaLabel="选择月份"
            values={months}
            value={draft.month}
            format={(month) => `${month}月`}
            onChange={(month) => setDraft((current) => ({ ...current, month }))}
          />
        </div>

        <footer className="memory-date-picker-actions">
          <button type="button" className="secondary" onClick={handleViewAll}>查看全部</button>
          <button type="button" className="primary" onClick={() => onConfirm(draft)}>确认</button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
