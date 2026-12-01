import { useLocation, useNavigate } from 'react-router-dom';
import { routes } from '../routes';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, MoreHorizontal, Play, Search, X } from 'lucide-react';
import { searchNotes } from '../api/notes';
import { fetchResearchTopic, searchResearchTopicNotes, type ResearchTopic } from '../api/research-topics';
import { formatUpdatedDateLabel } from '../utils/time';
import investmentAssistantAvatar from '../assets/investment-assistant-avatar.png';
import { InvestmentAssistantSheet } from '../components/InvestmentAssistantSheet';
import { useMobileViewportHeight } from '../utils/mobile-viewport';
import { buildNotePreview } from '../utils/note-preview';
import { consumeReturnToChat, hasReturnToChat } from '../utils/chunk-jump';
import { ResearchTopicSheetFlow } from '../components/ResearchTopicSheetFlow';

type SearchNote = {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  updatedAt: string;
  noteType: 'text' | 'voice';
  audioPath: string | null;
  audioLength: string | null;
  matchType: 'keyword' | 'semantic';
  score: number;
  matchedChunkCount: number;
};

type NoteSearchLocationState = {
  noteSearch?: {
    keyword: string;
    notes: SearchNote[];
    total: number;
    semanticSearch: boolean;
    scrollY: number;
  };
};

const industryKeywords = ['AI算力', '半导体', '通信设备', '无器件', '电气设备', 'IT设备', '电力', '矿物制品'];
const SEARCH_HISTORY_STORAGE_KEY = 'investment-note-search-history';
const SEARCH_ASSISTANT_SCOPE_STORAGE_KEY = 'investmentAssistantSearchScopeSelection';
const MAX_SEARCH_HISTORY_ITEMS = 20;

function readSearchHistory(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(SEARCH_HISTORY_STORAGE_KEY) ?? '[]');
    if (!Array.isArray(stored)) return [];

    return stored
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item, index, items) => Boolean(item) && items.indexOf(item) === index)
      .slice(0, MAX_SEARCH_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

function writeSearchHistory(history: string[]) {
  try {
    localStorage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify(history));
  } catch {
    // 搜索仍可正常使用；存储不可用时仅不保留历史记录。
  }
}

interface NotesSearchPageProps {
  active?: boolean;
}

export function NotesSearchPage({ active = true }: NotesSearchPageProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const topicId = new URLSearchParams(location.search).get('topicId')?.trim() || undefined;
  const topicSearchParams = new URLSearchParams(location.search);
  const shouldOpenTopicAssistant = topicSearchParams.get('assistant') === '1';
  const topicAssistantFullscreen = topicSearchParams.get('fullscreen') === '1';
  const searchPath = topicId ? routes.topicNoteSearch(topicId) : routes.noteSearch;
  const savedSearch = (location.state as NoteSearchLocationState | null)?.noteSearch;
  const inputRef = useRef<HTMLInputElement>(null);
  useMobileViewportHeight(active);
  const [keyword, setKeyword] = useState(savedSearch?.keyword ?? '');
  const [notes, setNotes] = useState<SearchNote[]>(savedSearch?.notes ?? []);
  const [total, setTotal] = useState(savedSearch?.total ?? 0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [investmentAssistantContinuingFlow, setInvestmentAssistantContinuingFlow] = useState(() => hasReturnToChat());
  const [investmentAssistantOpen, setInvestmentAssistantOpen] = useState(investmentAssistantContinuingFlow);
  const [investmentAssistantQuestion, setInvestmentAssistantQuestion] = useState<string | null>(null);
  const [activeTopic, setActiveTopic] = useState<ResearchTopic | null>(null);
  const [topicAssistantOpen, setTopicAssistantOpen] = useState(Boolean(topicId && shouldOpenTopicAssistant));
  const [searchNonce, setSearchNonce] = useState(0);
  const [searchHistory, setSearchHistory] = useState(readSearchHistory);
  const semanticSearchRef = useRef(savedSearch?.semanticSearch ?? false);
  const currentSemanticSearchRef = useRef(savedSearch?.semanticSearch ?? false);
  const latestSearchRef = useRef({ keyword, notes, total });
  const didRestoreScrollRef = useRef(false);
  const skipInitialSearchRef = useRef(Boolean(savedSearch?.keyword));

  useEffect(() => {
    if (consumeReturnToChat()) {
      setInvestmentAssistantContinuingFlow(true);
      setInvestmentAssistantOpen(true);
    }
  }, []);

  useEffect(() => {
    if (!topicId) {
      setActiveTopic(null);
      return;
    }
    let cancelled = false;
    fetchResearchTopic(topicId)
      .then((topic) => {
        if (!cancelled) setActiveTopic(topic);
      })
      .catch(() => {
        if (!cancelled) navigate(routes.notes, { replace: true });
      });
    return () => {
      cancelled = true;
    };
  }, [navigate, topicId]);

  useEffect(() => {
    if (topicId && (shouldOpenTopicAssistant || topicAssistantFullscreen)) setTopicAssistantOpen(true);
  }, [shouldOpenTopicAssistant, topicAssistantFullscreen, topicId]);

  latestSearchRef.current = { keyword, notes, total };

  const query = keyword.trim();
  const keywordNotes = notes.filter((note) => note.matchType === 'keyword');
  const semanticNotes = notes.filter((note) => note.matchType === 'semantic');
  const resultTotal = keywordNotes.length + semanticNotes.length;

  const persistSearchState = useCallback((next?: Partial<NoteSearchLocationState['noteSearch']>) => {
    navigate(searchPath, {
      replace: true,
      state: {
        noteSearch: {
          ...latestSearchRef.current,
          semanticSearch: currentSemanticSearchRef.current,
          scrollY: window.scrollY,
          ...next,
        },
      },
    });
  }, [navigate, searchPath]);

  const rememberSearch = useCallback((value: string) => {
    const nextKeyword = value.trim();
    if (!nextKeyword) return;

    setSearchHistory((current) => {
      const nextHistory = [
        nextKeyword,
        ...current.filter((item) => item !== nextKeyword),
      ].slice(0, MAX_SEARCH_HISTORY_ITEMS);
      writeSearchHistory(nextHistory);
      return nextHistory;
    });
  }, []);

  const removeSearchHistory = (value: string) => {
    setSearchHistory((current) => {
      const nextHistory = current.filter((item) => item !== value);
      writeSearchHistory(nextHistory);
      return nextHistory;
    });
  };

  const clearSearchHistory = () => {
    setSearchHistory([]);
    writeSearchHistory([]);
  };

  useEffect(() => {
    const canAutoFocus = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (canAutoFocus) {
      inputRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (didRestoreScrollRef.current || !savedSearch?.notes.length) return;

    didRestoreScrollRef.current = true;
    requestAnimationFrame(() => {
      window.scrollTo(0, savedSearch.scrollY ?? 0);
    });
  }, [savedSearch?.notes.length, savedSearch?.scrollY]);

  useEffect(() => {
    if (!query) {
      setNotes([]);
      setTotal(0);
      setLoading(false);
      setError(null);
      persistSearchState({ keyword: '', notes: [], total: 0, scrollY: 0 });
      return;
    }

    if (skipInitialSearchRef.current) {
      skipInitialSearchRef.current = false;
      return;
    }

    setLoading(true);
    setError(null);
    const semanticSearch = semanticSearchRef.current;
    const searchType = semanticSearch ? 'all' : 'keyword';
    currentSemanticSearchRef.current = semanticSearch;
    semanticSearchRef.current = false;
    const timer = window.setTimeout(() => {
      const request = topicId
        ? searchResearchTopicNotes(topicId, query, 20, 0, searchType)
        : searchNotes(query, 20, 0, searchType);
      request
        .then((data) => {
          const nextNotes: SearchNote[] = (data.items ?? []).map((item) => ({
            id: String(item.id),
            title: String(item.title || ''),
            summary: buildNotePreview(item.contentMarkdown, item.summary),
            tags: Array.isArray(item.tags) ? (item.tags as string[]) : [],
            updatedAt: String(item.updatedAt || item.createdAt || ''),
            noteType: item.noteType as 'text' | 'voice',
            audioPath: item.audioPath ? String(item.audioPath) : null,
            audioLength: item.audioLength ? String(item.audioLength) : null,
            matchType: item.matchType === 'semantic' ? 'semantic' : 'keyword',
            score: Number(item.score ?? 0),
            matchedChunkCount: Number(item.matchedChunkCount ?? 0),
          }));
          const nextTotal = data.total ?? 0;
          setTotal(nextTotal);
          setNotes(nextNotes);
          persistSearchState({
            keyword: query,
            notes: nextNotes,
            total: nextTotal,
            semanticSearch,
            scrollY: 0,
          });
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : '搜索失败');
          setNotes([]);
          setTotal(0);
        })
        .finally(() => {
          setLoading(false);
        });
    }, searchNonce === 0 ? 1000 : 0);

    return () => window.clearTimeout(timer);
  }, [persistSearchState, query, searchNonce, topicId]);

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    if (query) {
      rememberSearch(query);
      semanticSearchRef.current = true;
      setSearchNonce((value) => value + 1);
    }
  };

  const askInvestmentAssistant = () => {
    if (!query) return;
    if (topicId) {
      setTopicAssistantOpen(true);
      return;
    }
    sessionStorage.removeItem(SEARCH_ASSISTANT_SCOPE_STORAGE_KEY);
    setInvestmentAssistantContinuingFlow(false);
    setInvestmentAssistantQuestion(query);
    setInvestmentAssistantOpen(true);
  };

  const closeInvestmentAssistant = () => {
    setInvestmentAssistantOpen(false);
    setInvestmentAssistantContinuingFlow(false);
  };

  const renderKeywordGroup = (title: string, keywords: string[]) => (
    <section className="search-keyword-section">
      <h2 className="search-section-title">{title}</h2>
      <div className="search-keyword-grid">
        {keywords.map((item) => (
          <button key={item} className="search-keyword-pill" onClick={() => setKeyword(item)} type="button">
            {item}
          </button>
        ))}
      </div>
    </section>
  );

  const renderSearchHistory = () => {
    if (searchHistory.length === 0) return null;

    return (
      <section className="search-keyword-section">
        <div className="search-keyword-section-header">
          <h2 className="search-section-title">历史搜索</h2>
          <button className="search-history-clear" onClick={clearSearchHistory} type="button">
            清除全部
          </button>
        </div>
        <div className="search-keyword-grid">
          {searchHistory.map((item) => (
            <div key={item} className="search-history-pill">
              <button
                className="search-keyword-pill search-history-keyword"
                onClick={() => setKeyword(item)}
                type="button"
              >
                {item}
              </button>
              <button
                className="search-history-remove"
                onClick={() => removeSearchHistory(item)}
                type="button"
                aria-label={`删除历史搜索“${item}”`}
              >
                <X size={12} strokeWidth={2.4} />
              </button>
            </div>
          ))}
        </div>
      </section>
    );
  };

  const renderNoteGroup = (groupNotes: SearchNote[]) => {
    if (groupNotes.length === 0) {
      return null;
    }

    return (
      <section className="search-result-group">
        <div className="notes-list search-notes-list">
          {groupNotes.map((note) => (
            <article key={note.id} className="note-card">
              <a
                className="note-card-link"
                href={`${routes.noteDetail(note.id)}?from=search`}
                onClick={() => persistSearchState({ scrollY: window.scrollY })}
              >
                <h3 className="note-title">{note.title}</h3>
                <p className="note-summary">{note.summary}</p>

                {note.tags.length > 0 && (
                  <div className="note-tags">
                    {note.tags.slice(0, 3).map((tag) => (
                      <span key={tag} className="tag-pill">{tag}</span>
                    ))}
                  </div>
                )}

                {note.noteType === 'voice' && note.audioPath && (
                  <div className="audio-chip">
                    <span className="audio-dot">
                      <Play size={12} fill="currentColor" />
                    </span>
                    {note.audioLength && (
                      <span className="audio-length">{note.audioLength}</span>
                    )}
                  </div>
                )}

                <span className="note-time">{formatUpdatedDateLabel(note.updatedAt)}</span>
              </a>
              <button className="note-more" aria-label="更多" type="button">
                <MoreHorizontal size={18} />
              </button>
            </article>
          ))}
        </div>
      </section>
    );
  };

  return (
    <main
      className="notes-search-page"
      hidden={!active}
      aria-hidden={!active}
      style={{ display: active ? undefined : 'none' }}
    >
      <header className="notes-search-header">
        <a className="back-button" href={topicId ? routes.topicNotes(topicId) : routes.notes} aria-label="返回">
          <ChevronLeft size={26} strokeWidth={2.5} />
        </a>
        <form className="search-input-wrap" onSubmit={submitSearch}>
          <button className="search-submit-button" type="submit" aria-label="搜索笔记">
            <Search size={16} strokeWidth={2.5} />
          </button>
          <input
            ref={inputRef}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={activeTopic ? `搜索「${activeTopic.name}」` : '请输入笔记名称'}
            className="search-input"
          />
        </form>
      </header>

      {!query && (
        <div className="search-default-content">
          {renderSearchHistory()}
          {renderKeywordGroup('行业搜索', industryKeywords)}
        </div>
      )}

      {query && (
        <section className="search-results-content">
          <button className="ai-search-entry" onClick={askInvestmentAssistant} type="button">
            <img className="ai-avatar" src={investmentAssistantAvatar} alt="" aria-hidden="true" />
            <span>{topicId ? '用专题研究助手' : '用投资助手'}问一问“{query}”</span>
            <ChevronRight size={22} />
          </button>

          <h2 className="search-section-title result-title">{query}相关（{resultTotal}）</h2>

          {loading && (
            <div className="state-box compact">
              <Loader2 className="spin" size={24} />
              <span>搜索笔记中...</span>
            </div>
          )}

          {!loading && error && (
            <div className="state-box error compact">
              <span>搜索失败：{error}</span>
            </div>
          )}

          {!loading && !error && notes.length === 0 && (
            <div className="state-box compact">
              <span>没有找到相关笔记</span>
              <p className="empty-hint">语义搜索试试。</p>
            </div>
          )}

          {!loading && !error && notes.length > 0 && (
            renderNoteGroup([...keywordNotes, ...semanticNotes])
          )}
        </section>
      )}

      <InvestmentAssistantSheet
        key={investmentAssistantQuestion ?? 'search-assistant'}
        open={investmentAssistantOpen}
        continuingFlow={investmentAssistantContinuingFlow}
        onClose={closeInvestmentAssistant}
        initialInput={investmentAssistantQuestion ?? ''}
        autoSendInitialInput={investmentAssistantQuestion !== null}
        startNewSession={investmentAssistantQuestion !== null}
        scopeStorageKey={investmentAssistantQuestion !== null ? SEARCH_ASSISTANT_SCOPE_STORAGE_KEY : undefined}
      />

      {topicId && (
        <ResearchTopicSheetFlow
          open={topicAssistantOpen}
          fullscreen={topicAssistantFullscreen}
          initialView="assistant"
          initialTopicId={topicId}
          onExpandFullscreen={() => {
            navigate(`${routes.topicNoteSearch(topicId)}&assistant=1&fullscreen=1`, { state: location.state });
          }}
          onClose={() => {
            setTopicAssistantOpen(false);
            if (shouldOpenTopicAssistant || topicAssistantFullscreen) {
              navigate(routes.topicNoteSearch(topicId), { replace: true });
            }
          }}
        />
      )}
    </main>
  );
}
