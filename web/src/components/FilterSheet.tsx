import React, { useState, useEffect } from 'react';
import { X, Check, LayoutGrid, Mic, PenLine, ArrowDown, ArrowUp } from 'lucide-react';
import { usePageScrollLock } from '../utils/page-scroll-lock';

export interface FilterSelection {
  noteType: 'all' | 'text' | 'voice';
  sortBy: 'createdAt' | 'updatedAt';
  sortDirection: 'desc' | 'asc';
}

interface FilterSheetProps {
  open: boolean;
  selection: FilterSelection;
  onChange: (selection: FilterSelection) => void;
  onClose: () => void;
}

const NOTE_TYPE_OPTIONS: {
  value: FilterSelection['noteType'];
  label: string;
  icon: React.ReactNode;
}[] = [
  { value: 'all', label: '全部笔记', icon: <LayoutGrid size={18} strokeWidth={2} /> },
  { value: 'voice', label: '录音笔记', icon: <Mic size={18} strokeWidth={2} /> },
  { value: 'text', label: '文字笔记', icon: <PenLine size={18} strokeWidth={2} /> },
];

const SORT_OPTIONS: {
  value: FilterSelection['sortBy'];
  label: string;
}[] = [
  { value: 'updatedAt', label: '最后修改时间' },
  { value: 'createdAt', label: '创建时间' },
];

const DEFAULT_SELECTION: FilterSelection = {
  noteType: 'all',
  sortBy: 'updatedAt',
  sortDirection: 'desc',
};

export function FilterSheet({ open, selection, onChange, onClose }: FilterSheetProps) {
  const [local, setLocal] = useState<FilterSelection>(selection);
  usePageScrollLock(open);

  useEffect(() => {
    if (open) {
      setLocal(selection);
    }
  }, [open, selection]);

  if (!open) return null;

  const handleConfirm = () => {
    onChange(local);
    onClose();
  };

  const handleReset = () => {
    setLocal(DEFAULT_SELECTION);
  };

  return (
    <div className="filter-sheet-overlay" onClick={onClose}>
      <div className="filter-sheet" onClick={(e) => e.stopPropagation()}>
        <header className="filter-sheet-header">
          <h3 className="filter-sheet-title">筛选</h3>
          <button className="filter-sheet-close" onClick={onClose} type="button" aria-label="关闭">
            <X size={18} strokeWidth={2.4} />
          </button>
        </header>

        <div className="filter-sheet-body">
          <div className="filter-section">
            <h4 className="filter-section-title">显示笔记类型</h4>
            <div className="filter-grid">
              {NOTE_TYPE_OPTIONS.map((opt) => {
                const isActive = local.noteType === opt.value;
                return (
                  <button
                    key={opt.value}
                    className={`filter-grid-item${isActive ? ' active' : ''}`}
                    onClick={() => setLocal({ ...local, noteType: opt.value })}
                    type="button"
                  >
                    <span className="filter-grid-icon">{opt.icon}</span>
                    <span className="filter-grid-label">{opt.label}</span>
                    {isActive && (
                      <span className="filter-grid-check">
                        <Check size={14} strokeWidth={3} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="filter-section">
            <h4 className="filter-section-title">排序方式</h4>
            <div className="filter-sort-list">
              {SORT_OPTIONS.map((opt) => {
                const isActive = local.sortBy === opt.value;
                return (
                  <button
                    key={opt.value}
                    className={`filter-sort-item${isActive ? ' active' : ''}`}
                    onClick={() => setLocal({ ...local, sortBy: opt.value })}
                    type="button"
                  >
                    <span className="filter-sort-label">{opt.label}</span>
                    {isActive && (
                      <span
                        className="filter-sort-direction"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLocal({
                            ...local,
                            sortDirection: local.sortDirection === 'desc' ? 'asc' : 'desc',
                          });
                        }}
                        role="button"
                        tabIndex={0}
                      >
                        <span className="filter-sort-direction-text">
                          {local.sortDirection === 'desc' ? '由近到远' : '由远到近'}
                        </span>
                        {local.sortDirection === 'desc' ? (
                          <ArrowDown size={14} strokeWidth={2.5} />
                        ) : (
                          <ArrowUp size={14} strokeWidth={2.5} />
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <footer className="filter-sheet-footer">
          <button className="filter-btn reset" onClick={handleReset} type="button">
            重置
          </button>
          <button className="filter-btn confirm" onClick={handleConfirm} type="button">
            完成
          </button>
        </footer>
      </div>
    </div>
  );
}
