import { routes } from '../routes';
import React, { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, FileText, Link, Loader2, Mic, Search, Check, X } from 'lucide-react';
import { fetchNotes, searchNotes } from '../api/notes';
import { formatUpdatedDateLabel } from '../utils/time';
import {
  INVESTMENT_ASSISTANT_LEGACY_SCOPE_STORAGE_KEYS,
  INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY,
  type ScopeSelection,
} from '../components/InvestmentAssistantSheet';
import { useMobileViewportHeight } from '../utils/mobile-viewport';
import { buildNotePreview } from '../utils/note-preview';

interface SelectableNote {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  updatedAt: string;
  noteType: 'text' | 'voice';
  sourceType: 'user' | 'imported';
  audioPath: string | null;
  audioLength: string | null;
}

interface SelectedNote {
  id: string;
  title: string;
}

type StoredScopeSelection = Partial<ScopeSelection>;

interface NoteSelectPanelProps {
  embedded?: boolean;
  initialSelection?: ScopeSelection;
  onCancel?: () => void;
  onConfirm?: (selection: Pick<ScopeSelection, 'noteIds' | 'noteTitles'>) => void;
  storageKey?: string;
  returnTo?: string;
}

const PAGE_SIZE = 50;

function readStoredSelection(storageKey: string): StoredScopeSelection {
  const storageKeys = [storageKey, ...INVESTMENT_ASSISTANT_LEGACY_SCOPE_STORAGE_KEYS.filter((key) => key !== storageKey)];
  const sourceKey = storageKeys.find((key) => sessionStorage.getItem(key));
  const stored = sourceKey ? sessionStorage.getItem(sourceKey) : null;
  if (!stored) return {};
  try {
    return JSON.parse(stored) as StoredScopeSelection;
  } catch {
    sessionStorage.removeItem(storageKey);
    INVESTMENT_ASSISTANT_LEGACY_SCOPE_STORAGE_KEYS.forEach((key) => sessionStorage.removeItem(key));
    return {};
  }
}

function mapNotes(items: any[]): SelectableNote[] {
  return items.map((item) => ({
    id: String(item.id),
    title: String(item.title || ''),
    summary: buildNotePreview(item.contentMarkdown, item.summary),
    tags: Array.isArray(item.tags) ? (item.tags as string[]) : [],
    updatedAt: String(item.updatedAt || item.createdAt || ''),
    noteType: item.noteType as 'text' | 'voice',
    sourceType: item.sourceType as 'user' | 'imported',
    audioPath: item.audioPath ? String(item.audioPath) : null,
    audioLength: item.audioLength ? String(item.audioLength) : null,
  }));
}

function selectionMapFromValues(noteIds: string[] = [], noteTitles: string[] = []) {
  return new Map(noteIds.map((id, index) => [
    String(id),
    { id: String(id), title: String(noteTitles[index] || id) },
  ]));
}

export function NoteSelectPanel({ embedded = false, initialSelection, onCancel, onConfirm, storageKey = INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY, returnTo = routes.notes }: NoteSelectPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  useMobileViewportHeight(true);
  const [keyword, setKeyword] = useState('');
  const [notes, setNotes] = useState<SelectableNote[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Map<string, SelectedNote>>(new Map());
  const [searchNonce, setSearchNonce] = useState(0);
  const [activeSearchType, setActiveSearchType] = useState<'keyword' | 'all'>('keyword');
  const semanticSearchRef = useRef(false);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const query = keyword.trim();

  const loadAllNotes = () => {
    setLoading(true);
    setError(null);
    setLoadMoreError(null);
    fetchNotes(PAGE_SIZE, 0)
      .then((data) => {
        setTotal(data.total ?? 0);
        setNotes(mapNotes(data.items ?? []));
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : '加载失败');
        setNotes([]);
        setTotal(0);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (initialSelection) {
      setSelected(selectionMapFromValues(initialSelection.noteIds, initialSelection.noteTitles));
    } else {
      const stored = readStoredSelection(storageKey);
      const noteIds = Array.isArray(stored.noteIds) ? stored.noteIds : [];
      const noteTitles = Array.isArray(stored.noteTitles) ? stored.noteTitles : [];
      setSelected(selectionMapFromValues(noteIds, noteTitles));
    }
  }, [initialSelection, storageKey]);

  useEffect(() => {
    if (!query) {
      loadAllNotes();
      return;
    }

    setLoading(true);
    setError(null);
    setLoadMoreError(null);
    const searchType = semanticSearchRef.current ? 'all' : 'keyword';
    setActiveSearchType(searchType);
    semanticSearchRef.current = false;
    const timer = window.setTimeout(() => {
      searchNotes(query, PAGE_SIZE, 0, searchType)
        .then((data) => {
          setTotal(data.total ?? 0);
          setNotes(mapNotes(data.items ?? []));
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : '搜索失败');
          setNotes([]);
          setTotal(0);
        })
        .finally(() => setLoading(false));
    }, 260);

    return () => window.clearTimeout(timer);
  }, [query, searchNonce]);

  const hasMore = notes.length < total;

  const loadMoreNotes = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;

    setLoadingMore(true);
    setLoadMoreError(null);
    const request = query
      ? searchNotes(query, PAGE_SIZE, notes.length, activeSearchType)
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
  }, [activeSearchType, hasMore, loading, loadingMore, notes.length, query]);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    if (!query) return;
    semanticSearchRef.current = true;
    setSearchNonce((value) => value + 1);
  };

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || loading || loadMoreError || !hasMore) return;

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
  }, [hasMore, loadMoreError, loadMoreNotes, loading]);

  const toggleSelect = (note: SelectableNote) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(note.id)) {
        next.delete(note.id);
      } else {
        next.set(note.id, { id: note.id, title: note.title });
      }
      return next;
    });
  };

  const handleConfirm = () => {
    const values = Array.from(selected.values());
    const nextSelection = {
      noteIds: values.map((note) => note.id),
      noteTitles: values.map((note) => note.title),
    };

    if (onConfirm) {
      onConfirm(nextSelection);
      return;
    }

    const stored = readStoredSelection(storageKey);
    sessionStorage.setItem(storageKey, JSON.stringify({
      ...stored,
      ...nextSelection,
      mode: 'notes',
      title: undefined,
      tags: [],
      datePreset: 'any',
      updatedAtStart: undefined,
      updatedAtEnd: undefined,
      sourceTypes: ['user', 'imported'],
      shouldOpen: true,
      updatedAt: Date.now(),
    }));

    window.location.href = returnTo;
  };

  const handleCancel = () => {
    if (onCancel) {
      onCancel();
      return;
    }
    window.location.href = returnTo;
  };

  const selectedCount = selected.size;
  const rootClassName = embedded ? 'note-select-page note-select-page-embedded' : 'note-select-page';

  return (
    <main className={rootClassName}>
      <header className="note-select-header">
        {embedded ? (
          <span className="note-select-header-spacer" />
        ) : (
          <button className="back-button" onClick={handleCancel} type="button" aria-label="返回">
            <ChevronLeft size={30} strokeWidth={2.5} />
          </button>
        )}
        <h1 className="note-select-title">选择笔记</h1>
        <button className="note-select-close" onClick={handleCancel} type="button" aria-label="关闭">
          <X size={30} strokeWidth={2.5} />
        </button>
      </header>

      <div className="note-select-search">
        <form className="search-input-wrap" onSubmit={submitSearch}>
          <button className="search-submit-button" type="submit" aria-label="搜索笔记">
            <Search size={16} strokeWidth={2.5} />
          </button>
          <input
            ref={inputRef}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索笔记"
            className="search-input"
          />
        </form>
      </div>

      <section className="note-select-list">
        {loading && (
          <div className="state-box compact">
            <Loader2 className="spin" size={24} />
            <span>{query ? '搜索笔记中...' : '加载笔记中...'}</span>
          </div>
        )}

        {!loading && error && (
          <div className="state-box error compact">
            <span>{query ? '搜索失败' : '加载失败'}：{error}</span>
          </div>
        )}

        {!loading && !error && notes.length === 0 && (
          <div className="state-box compact">
            <span>{query ? '没有找到相关笔记' : '暂无笔记'}</span>
            {query && <p className="empty-hint">语义搜索试试。</p>}
          </div>
        )}

        {!loading && !error && notes.length > 0 && (
          <div className="notes-list">
            {notes.map((note) => {
              const isSelected = selected.has(note.id);
              return (
                <article
                  key={note.id}
                  className={`note-card note-select-card${isSelected ? ' selected' : ''}`}
                  onClick={() => toggleSelect(note)}
                >
                  <div className="note-select-row">
                    <div className="note-select-type-icon">
                      {note.noteType === 'voice' ? <Mic size={22} strokeWidth={2} /> : note.sourceType === 'imported' ? <Link size={22} strokeWidth={2} /> : <FileText size={22} strokeWidth={2} />}
                    </div>
                    <div className="note-select-content">
                      <h3 className="note-title">{note.title}</h3>
                      <div className="note-select-meta">
                        <span>{note.sourceType === 'imported' ? 'AI链接笔记' : note.noteType === 'voice' ? 'AI语音笔记' : '图文笔记'}</span>
                        <span>{formatUpdatedDateLabel(note.updatedAt)}</span>
                      </div>
                    </div>
                    <div className={`note-select-check${isSelected ? ' checked' : ''}`}>
                      {isSelected && <Check size={16} strokeWidth={3} />}
                    </div>
                  </div>
                </article>
              );
            })}
            {loadMoreError && (
              <div className="load-more-error">{loadMoreError}</div>
            )}
            {hasMore ? (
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
            )}
          </div>
        )}
      </section>

      <footer className="note-select-footer">
        <span>已选中{selectedCount}条内容{total > 0 ? ` / 共${total}条` : ''}</span>
        <button className="note-select-confirm" onClick={handleConfirm} type="button">
          完成
        </button>
      </footer>
    </main>
  );
}

export function NoteSelectPage() {
  const [searchParams] = useSearchParams();
  const surface = searchParams.get('surface');
  const fromAssistantPage = surface === 'page';

  return (
    <NoteSelectPanel
      storageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
      returnTo={fromAssistantPage ? routes.assistant : routes.notes}
    />
  );
}
