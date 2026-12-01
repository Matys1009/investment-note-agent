import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Search,
  Check,
  FileText,
  Link,
  Mic,
  Loader2,
  Plus,
} from 'lucide-react';
import { fetchNotes, searchNotes } from '../api/notes';
import { listResearchTopicNotes, searchResearchTopicNotes } from '../api/research-topics';
import { formatUpdatedDateLabel } from '../utils/time';
import {
  SCOPE_DATE_PRESETS,
  SCOPE_TAG_OPTIONS,
  type ScopeMode,
  type ScopeSelection,
} from './InvestmentAssistantSheet';
import {
  clampSheetHeight,
  focusWithoutViewportScroll,
  useKeyboardBackdrop,
  useMobileKeyboardViewportSession,
  useMobileViewportHeight,
} from '../utils/mobile-viewport';
import { usePageScrollLock } from '../utils/page-scroll-lock';

const CUSTOM_TAGS_STORAGE_KEY = 'investmentAssistantCustomTags';
const PAGE_SIZE = 50;
const EMPTY_TOPIC_TAGS: string[] = [];

function parseTags(input: string): string[] {
  return input
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function readCustomTags(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TAGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(String).map((s) => s.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function writeCustomTags(tags: string[]) {
  try {
    localStorage.setItem(CUSTOM_TAGS_STORAGE_KEY, JSON.stringify(tags));
  } catch {
    // ignore
  }
}
interface ScopeSheetProps {
  open: boolean;
  selection: ScopeSelection;
  onChange: (selection: ScopeSelection) => void;
  onClose: () => void;
  topicId?: string;
  topicTags?: string[];
}

interface SelectableNote {
  id: string;
  title: string;
  noteType: 'text' | 'voice';
  sourceType: 'user' | 'imported';
  updatedAt: string;
}

function mapNotes(items: any[]): SelectableNote[] {
  return items.map((item) => ({
    id: String(item.id),
    title: String(item.title || ''),
    noteType: item.noteType as 'text' | 'voice',
    sourceType: item.sourceType as 'user' | 'imported',
    updatedAt: String(item.updatedAt || item.createdAt || ''),
  }));
}

export function ScopeSheet({ open, selection, onChange, onClose, topicId, topicTags = EMPTY_TOPIC_TAGS }: ScopeSheetProps) {
  const [local, setLocal] = useState<ScopeSelection>(selection);
  const [keyword, setKeyword] = useState('');
  const [notes, setNotes] = useState<SelectableNote[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [searchNonce, setSearchNonce] = useState(0);
  const [activeSearchType, setActiveSearchType] = useState<'keyword' | 'all'>('keyword');
  const semanticSearchRef = useRef(false);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const [customTags, setCustomTags] = useState<string[]>(() => readCustomTags());
  const [tagEditorOpen, setTagEditorOpen] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [showTagInput, setShowTagInput] = useState(false);
  const [tagInputActivated, setTagInputActivated] = useState(false);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const viewportHeight = useMobileViewportHeight(open);
  const keyboardBackdrop = useKeyboardBackdrop(open);
  const keyboardViewportSession = useMobileKeyboardViewportSession(open);
  const tagEditorViewportHeightRef = useRef(viewportHeight);
  usePageScrollLock(open);

  useEffect(() => {
    writeCustomTags(customTags);
  }, [customTags]);

  useEffect(() => {
    if (!showTagInput) return;
    focusWithoutViewportScroll(tagInputRef.current);
  }, [showTagInput]);

  const commitTagInput = () => {
    const additions = parseTags(tagInput);
    if (additions.length === 0) {
      setTagInput('');
      return;
    }
    setCustomTags((prev) => {
      const seen = new Set(prev);
      const next = [...prev];
      additions.forEach((tag) => {
        if (!seen.has(tag) && !SCOPE_TAG_OPTIONS.includes(tag)) {
          seen.add(tag);
          next.push(tag);
        }
      });
      return next;
    });
    setLocal((prev) => {
      const seen = new Set(prev.tags);
      const next = [...prev.tags];
      additions.forEach((tag) => {
        if (!seen.has(tag)) {
          seen.add(tag);
          next.push(tag);
        }
      });
      return next.length === prev.tags.length ? prev : { ...prev, tags: next };
    });
    setTagInput('');
  };

  useEffect(() => {
    if (open) {
      setLocal(topicId && selection.mode === 'filter'
        ? {
          ...selection,
          tags: selection.tags.filter((tag) => topicTags.includes(tag)),
        }
        : selection);
      setKeyword('');
      semanticSearchRef.current = false;
    }
  }, [open, selection, topicId, topicTags]);

  const query = keyword.trim();

  useEffect(() => {
    if (!open) return;

    if (!query) {
      let cancelled = false;
      setLoading(true);
      setError(null);
      setLoadMoreError(null);
      const request = topicId
        ? listResearchTopicNotes(topicId, PAGE_SIZE, 0)
        : fetchNotes(PAGE_SIZE, 0);
      request
        .then((data) => {
          if (cancelled) return;
          setTotal(data.total ?? 0);
          setNotes(mapNotes(data.items ?? []));
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : '加载失败');
          setNotes([]);
          setTotal(0);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setLoadMoreError(null);
    const searchType = semanticSearchRef.current ? 'all' : 'keyword';
    setActiveSearchType(searchType);
    semanticSearchRef.current = false;
    const timer = window.setTimeout(() => {
      const request = topicId
        ? searchResearchTopicNotes(topicId, query, PAGE_SIZE, 0, searchType)
        : searchNotes(query, PAGE_SIZE, 0, searchType);
      request
        .then((data) => {
          if (cancelled) return;
          setTotal(data.total ?? 0);
          setNotes(mapNotes(data.items ?? []));
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : '搜索失败');
          setNotes([]);
          setTotal(0);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, searchNonce === 0 ? 260 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, searchNonce, topicId]);

  const hasMore = notes.length < total;

  const loadMoreNotes = useCallback(() => {
    if (!open || loading || loadingMore || !hasMore) return;

    setLoadingMore(true);
    setLoadMoreError(null);
    const request = query
      ? topicId
        ? searchResearchTopicNotes(topicId, query, PAGE_SIZE, notes.length, activeSearchType)
        : searchNotes(query, PAGE_SIZE, notes.length, activeSearchType)
      : topicId
        ? listResearchTopicNotes(topicId, PAGE_SIZE, notes.length)
        : fetchNotes(PAGE_SIZE, notes.length);

    request
      .then((data) => {
        setTotal(data.total ?? 0);
        setNotes((prev) => [...prev, ...mapNotes(data.items ?? [])]);
      })
      .catch((err) => {
        setLoadMoreError(err instanceof Error ? err.message : '加载更多失败，请重试');
      })
      .finally(() => {
        setLoadingMore(false);
      });
  }, [activeSearchType, hasMore, loading, loadingMore, notes.length, open, query, topicId]);

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || !open || local.mode !== 'notes' || loading || loadMoreError || !hasMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadMoreNotes();
        }
      },
      { rootMargin: '160px 0px' },
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, loadMoreError, loadMoreNotes, loading, local.mode, open]);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    if (query) {
      semanticSearchRef.current = true;
      setSearchNonce((value) => value + 1);
    }
  };

  if (!open) return null;

  const selectedSet = new Set(local.noteIds);

  const toggleNote = (note: SelectableNote) => {
    const exists = selectedSet.has(note.id);
    const noteIds = exists
      ? local.noteIds.filter((id) => id !== note.id)
      : [...local.noteIds, note.id];
    const noteTitles = exists
      ? local.noteTitles.filter((_, idx) => local.noteIds[idx] !== note.id)
      : [...local.noteTitles, note.title];
    setLocal({
      ...local,
      noteIds,
      noteTitles,
      ...(noteIds.length > 0 ? {
        mode: 'notes' as const,
        title: undefined,
        tags: [],
        datePreset: 'any' as const,
        updatedAtStart: undefined,
        updatedAtEnd: undefined,
        sourceTypes: ['user' as const, 'imported' as const],
      } : {}),
    });
  };

  const switchMode = (mode: ScopeMode) => {
    setLocal({
      ...local,
      mode,
      ...(mode === 'notes'
        ? {
          title: undefined,
          tags: [],
          datePreset: 'any' as const,
          updatedAtStart: undefined,
          updatedAtEnd: undefined,
          sourceTypes: ['user' as const, 'imported' as const],
        }
        : {
          noteIds: [],
          noteTitles: [],
          ...(topicId ? { tags: [...topicTags] } : {}),
        }),
    });
  };

  const hasFilter = !!(
    (topicId && local.mode === 'filter') ||
    local.title?.trim() ||
    local.tags.length > 0 ||
    local.datePreset !== 'any'
  );

  const handleConfirm = () => {
    const next = local.noteIds.length > 0
      ? {
        ...local,
        mode: 'notes' as const,
        title: undefined,
        tags: [],
        datePreset: 'any' as const,
        updatedAtStart: undefined,
        updatedAtEnd: undefined,
        sourceTypes: ['user' as const, 'imported' as const],
      }
      : local.mode === 'filter'
        ? { ...local, noteIds: [], noteTitles: [] }
        : local;
    onChange({ ...next, shouldOpen: false });
    onClose();
  };

  const handleCancel = () => {
    onClose();
  };

  const selectedCount = local.noteIds.length;
  const tagKeyboardVisible = tagEditorOpen
    && tagInputActivated
    && (
      showTagInput
      || viewportHeight < tagEditorViewportHeightRef.current - 80
      || viewportHeight < 560
    );
  const compactTagSheetHeight = Math.min(430, clampSheetHeight(viewportHeight, {
    ratio: 0.5,
    preferredMin: 320,
    hardMin: 220,
    topGap: 12,
  }));
  const tagSheetHeight = tagKeyboardVisible
    ? Math.max(1, viewportHeight - 12)
    : compactTagSheetHeight;

  const openTagEditor = () => {
    tagEditorViewportHeightRef.current = Math.max(
      viewportHeight,
      window.innerHeight,
      document.documentElement.clientHeight,
    );
    setTagInputActivated(false);
    setTagEditorOpen(true);
  };

  const closeTagEditor = () => {
    setTagEditorOpen(false);
    setShowTagInput(false);
    setTagInputActivated(false);
    setTagInput('');
  };

  return createPortal(
    <div
      className={`scope-sheet-overlay${keyboardBackdrop.visible ? ' has-keyboard-backdrop' : ''}${tagEditorOpen ? ' has-tag-editor' : ''}`}
      onClick={handleCancel}
      onPointerDownCapture={keyboardViewportSession.handlers.onPointerDownCapture}
      onFocusCapture={(event) => {
        keyboardBackdrop.onFocusCapture(event);
        keyboardViewportSession.handlers.onFocusCapture(event);
      }}
      onBlurCapture={(event) => {
        keyboardBackdrop.onBlurCapture(event);
        keyboardViewportSession.handlers.onBlurCapture(event);
      }}
    >
      <div className="scope-sheet scope-sheet-v2" onClick={(e) => e.stopPropagation()}>
        <header className="scope-sheet-header">
          <h3 className="scope-sheet-title">设置检索范围</h3>
          <button
            className="scope-sheet-close"
            onClick={handleCancel}
            type="button"
            aria-label="关闭"
          >
            <X size={18} strokeWidth={2.4} />
          </button>
        </header>

        <div className="scope-tabs">
          <button
            className={`scope-tab${local.mode === 'notes' ? ' active' : ''}`}
            onClick={() => switchMode('notes')}
            type="button"
          >
            指定笔记
          </button>
          <button
            className={`scope-tab${local.mode === 'filter' ? ' active' : ''}`}
            onClick={() => switchMode('filter')}
            type="button"
          >
            条件筛选
          </button>
        </div>

        {local.mode === 'notes' ? (
          <div className="scope-tab-pane">
            <p className="scope-pane-desc">
              仅从你明确选择的笔记中检索，适合针对特定材料提问。
            </p>

            <form className="scope-search" onSubmit={submitSearch}>
              <label className="scope-search-wrap">
                <button className="scope-search-submit" type="submit" aria-label="语义搜索">
                  <Search size={16} strokeWidth={2.5} />
                </button>
                <input
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="搜索笔记"
                  className="scope-search-input"
                  type="text"
                />
              </label>
            </form>

            <div className="scope-note-list">
              {loading && (
                <div className="scope-note-state">
                  <Loader2 className="spin" size={20} />
                  <span>{query ? '搜索中...' : '加载中...'}</span>
                </div>
              )}

              {!loading && error && (
                <div className="scope-note-state error">
                  <span>{query ? '搜索失败' : '加载失败'}：{error}</span>
                </div>
              )}

              {!loading && !error && notes.length === 0 && (
                <div className="scope-note-state">
                  <span>{query ? '没有找到相关笔记' : '暂无笔记'}</span>
                </div>
              )}

              {!loading && !error && notes.map((note) => {
                const isSelected = selectedSet.has(note.id);
                const typeIcon = note.noteType === 'voice'
                  ? <Mic size={18} strokeWidth={2} />
                  : note.sourceType === 'imported'
                    ? <Link size={18} strokeWidth={2} />
                    : <FileText size={18} strokeWidth={2} />;
                return (
                  <button
                    key={note.id}
                    className={`scope-note-item${isSelected ? ' selected' : ''}`}
                    onClick={() => toggleNote(note)}
                    type="button"
                  >
                    <div className="scope-note-icon">{typeIcon}</div>
                    <div className="scope-note-content">
                      <h4 className="scope-note-title">{note.title}</h4>
                      <div className="scope-note-meta">
                        <span>
                          {note.sourceType === 'imported'
                            ? '导入资料'
                            : note.noteType === 'voice'
                              ? '语音笔记'
                              : '文字笔记'}
                        </span>
                        <span>{formatUpdatedDateLabel(note.updatedAt)}</span>
                      </div>
                    </div>
                    <div className={`scope-note-check${isSelected ? ' checked' : ''}`}>
                      {isSelected && <Check size={14} strokeWidth={3} />}
                    </div>
                  </button>
                );
              })}

              {!loading && !error && notes.length > 0 && loadMoreError && (
                <div className="load-more-error">{loadMoreError}</div>
              )}

              {!loading && !error && notes.length > 0 && (hasMore ? (
                <div ref={loadMoreRef} className="load-more-sentinel">
                  {loadingMore ? (
                    <>
                      <Loader2 className="spin" size={18} />
                      <span>加载更多中...</span>
                    </>
                  ) : (
                    <span>上滑加载更多</span>
                  )}
                </div>
              ) : (
                <div className="load-more-done">已加载全部笔记</div>
              ))}
            </div>

            <div className="scope-pane-status">
              已选择 {selectedCount} 篇笔记
            </div>
          </div>
        ) : (
          <div className="scope-tab-pane">
            <section className="scope-filter-section">
              <h4 className="scope-filter-title">标题关键字</h4>
              <input
                className="scope-filter-input"
                value={local.title ?? ''}
                onChange={(e) => setLocal({ ...local, title: e.target.value })}
                placeholder="例如：新能源行业策略"
                type="text"
              />
            </section>

            <section className="scope-filter-section">
              <h4 className="scope-filter-title">创建时间</h4>
              <div className="scope-chips">
                {SCOPE_DATE_PRESETS.map((preset) => {
                  const isActive = local.datePreset === preset.value;
                  return (
                    <button
                      key={preset.value}
                      className={`scope-chip${isActive ? ' active' : ''}`}
                      onClick={() => setLocal({ ...local, datePreset: preset.value })}
                      type="button"
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="scope-filter-section">
              <h4 className="scope-filter-title">
                笔记标签
                <span className="scope-filter-hint">（可多选）</span>
              </h4>
              <div className="scope-chips">
                {(topicId ? topicTags : [...SCOPE_TAG_OPTIONS, ...customTags]).map((tag) => {
                  const isActive = local.tags.includes(tag);
                  return (
                    <button
                      key={tag}
                      className={`scope-chip${isActive ? ' active' : ''}`}
                      onClick={() => {
                        const tags = isActive
                          ? local.tags.filter((item) => item !== tag)
                          : [...local.tags, tag];
                        setLocal({ ...local, tags });
                      }}
                      type="button"
                    >
                      {tag}
                    </button>
                  );
                })}
                {!topicId && (
                  <button
                    className="scope-chip scope-chip-add"
                    onClick={openTagEditor}
                    type="button"
                    aria-label="添加标签"
                  >
                    <Plus size={14} strokeWidth={2.4} />
                  </button>
                )}
              </div>
            </section>

            <p className="scope-filter-summary">
              {hasFilter ? '已设置筛选条件' : '未设置条件，将检索全部内容'}
            </p>
          </div>
        )}

        <footer className="scope-sheet-footer">
          <button
            className="scope-sheet-confirm"
            onClick={handleConfirm}
            type="button"
            disabled={local.mode === 'notes' && selectedCount === 0}
          >
            确认检索范围
          </button>
        </footer>
      </div>

      {!topicId && tagEditorOpen && (
        <div
          className={`tag-manage-sheet-overlay${keyboardBackdrop.visible ? ' has-keyboard-backdrop' : ''}`}
          onClick={closeTagEditor}
        >
          <div className="tag-manage-sheet-backdrop" aria-hidden="true" />
          <section
            className={`tag-manage-sheet${tagInputActivated ? ' has-input-session' : ''}${tagKeyboardVisible ? ' is-keyboard-open' : ''}`}
            style={{ height: tagSheetHeight, maxHeight: tagSheetHeight }}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="tag-manage-header">
              <h3>标签管理</h3>
              <button
                className="tag-manage-close"
                type="button"
                onClick={closeTagEditor}
                aria-label="关闭"
              >
                <X size={18} />
              </button>
            </header>
            <div className="tag-manage-body">
              <div className="tag-manage-chips">
                {customTags.map((tag) => (
                  <span className="tag-manage-chip" key={tag}>
                    <span className="tag-manage-chip-label">{tag}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomTags((prev) =>
                          prev.filter((item) => item !== tag),
                        );
                        setLocal((prev) => ({
                          ...prev,
                          tags: prev.tags.filter((item) => item !== tag),
                        }));
                      }}
                      aria-label={`删除标签 ${tag}`}
                    >
                      <X size={14} />
                    </button>
                  </span>
                ))}
                {showTagInput ? (
                  <input
                    ref={tagInputRef}
                    type="text"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitTagInput();
                        setShowTagInput(false);
                      } else if (e.key === 'Escape') {
                        setShowTagInput(false);
                        setTagInput('');
                      }
                    }}
                    onBlur={() => {
                      if (tagInput.trim()) {
                        commitTagInput();
                      }
                      setShowTagInput(false);
                      setTagInput('');
                    }}
                    placeholder="输入新标签"
                    className="tag-manage-input"
                  />
                ) : (
                  <button
                    className="tag-manage-add-new"
                    type="button"
                    onClick={() => {
                      setTagInputActivated(true);
                      setShowTagInput(true);
                    }}
                  >
                    新增...
                  </button>
                )}
              </div>
              {customTags.length === 0 && !showTagInput && (
                <p className="tag-manage-error">暂无自定义标签，点击「新增...」添加。</p>
              )}
            </div>
            <footer className="tag-manage-actions">
              <button
                className="primary"
                type="button"
                onClick={closeTagEditor}
              >
                完成
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>,
    document.body,
  );
}
