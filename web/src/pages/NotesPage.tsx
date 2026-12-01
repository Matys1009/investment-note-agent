import { routes } from '../routes';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  Mic,
  PenLine,
  Search,
  Loader2,
  MoreHorizontal,
  MoreVertical,
  Pencil,
  Play,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { deleteNote, fetchNotes, type Note } from '../api/notes';
import { listChatSessions } from '../api/chat';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { InvestmentAssistantSheet, INVESTMENT_ASSISTANT_LEGACY_SCOPE_STORAGE_KEYS, INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY } from '../components/InvestmentAssistantSheet';
import { RecordSheet } from '../components/RecordSheet';
import { FilterSheet } from '../components/FilterSheet';
import type { FilterSelection } from '../components/FilterSheet';
import { NoteActionSheet } from '../components/NoteActionSheet';
import { NoteEditorSheet } from '../components/NoteEditorSheet';
import { NotesMenuIcon, NotesOverviewDrawer } from '../components/NotesOverviewDrawer';
import {
  clearAssistantSnapshot,
  consumeReturnToChat,
  getResumeSessionId,
  hasReturnToChat,
  markReturnToChat,
  setResumeSessionId as persistResumeSessionId,
} from '../utils/chunk-jump';
import { formatUpdatedDateLabel } from '../utils/time';
import { buildNotePreview } from '../utils/note-preview';
import { useMobileViewportHeight } from '../utils/mobile-viewport';
import { usePageScrollLock } from '../utils/page-scroll-lock';
import investmentAssistantAvatar from '../assets/investment-assistant-avatar.png';
import {
  deleteResearchTopic,
  fetchResearchTopic,
  listResearchTopicNotes,
  listResearchTopics,
  type ResearchTopic,
} from '../api/research-topics';
import { ResearchTopicCreatePage } from './ResearchTopicCreatePage';
import { ResearchTopicSheetFlow } from '../components/ResearchTopicSheetFlow';
import {
  clearResearchTopicResumeState,
  getResearchTopicChatState,
  getLastInvestmentAssistantMode,
  getLastResearchTopicId,
  setLastInvestmentAssistantModeGeneral,
  setLastInvestmentAssistantModeTopic,
  setLastResearchTopicId,
  setResearchTopicChatState,
  startFreshResearchTopicAssistant,
} from '../utils/research-topic-chat-state';

type NoteSummary = {
  id: string;
  title: string;
  summary: string;
  contentMarkdown: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  noteType: 'text' | 'voice';
  audioPath: string | null;
  audioLength: string | null;
};

type TopicEditor = 'create' | ResearchTopic | null;

type ResearchAssistantReturnState = {
  researchAssistantReturn?: {
    surface: 'sheet' | 'page';
    path: string;
  };
};

const PAGE_SIZE = 50;
const LIST_ACTION_MENU_WIDTH = 148;
const LIST_ACTION_MENU_HEIGHT = 142;
const LIST_ACTION_MENU_GAP = 8;

const mapNoteSummary = (item: Note): NoteSummary => ({
  id: String(item.id),
  title: String(item.title || ''),
  summary: buildNotePreview(item.contentMarkdown, item.summary),
  contentMarkdown: String(item.contentMarkdown || ''),
  tags: Array.isArray(item.tags) ? (item.tags as string[]) : [],
  createdAt: String(item.createdAt || ''),
  updatedAt: String(item.updatedAt || item.createdAt || ''),
  noteType: item.noteType as 'text' | 'voice',
  audioPath: item.audioPath ? String(item.audioPath) : null,
  audioLength: item.audioLength ? String(item.audioLength) : null,
});

interface NotesPageProps {
  active?: boolean;
}

export function NotesPage({ active = true }: NotesPageProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const searchParams = new URLSearchParams(location.search);
  const topicId = searchParams.get('topicId')?.trim() || undefined;
  const emptyTopicView = searchParams.get('view') === 'topics' && !topicId;
  const topicNotesMode = Boolean(topicId || emptyTopicView);
  const shouldOpenTopicAssistant = searchParams.get('assistant') === '1';
  const topicAssistantFullscreen = searchParams.get('fullscreen') === '1';
  const routedTopicAssistant = Boolean(topicId && (shouldOpenTopicAssistant || topicAssistantFullscreen));
  const assistantReturn = (location.state as ResearchAssistantReturnState | null)?.researchAssistantReturn;
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [allNotesTotal, setAllNotesTotal] = useState(0);
  const [voiceTotal, setVoiceTotal] = useState(0);
  const [textTotal, setTextTotal] = useState(0);
  const [topics, setTopics] = useState<ResearchTopic[]>([]);
  const [topicsLoading, setTopicsLoading] = useState(true);
  const [topicsError, setTopicsError] = useState<string | null>(null);
  const [activeTopic, setActiveTopic] = useState<ResearchTopic | null>(null);
  const [topicDropdownOpen, setTopicDropdownOpen] = useState(false);
  const [activeActionTopicId, setActiveActionTopicId] = useState<string | null>(null);
  const [topicEditor, setTopicEditor] = useState<TopicEditor>(null);
  const [deleteTopicTarget, setDeleteTopicTarget] = useState<ResearchTopic | null>(null);
  const [deletingTopicId, setDeletingTopicId] = useState<string | null>(null);
  const [topicAssistantOpen, setTopicAssistantOpen] = useState(shouldOpenTopicAssistant);
  const [embeddedTopicAssistant, setEmbeddedTopicAssistant] = useState<{
    topicId: string;
    topic?: ResearchTopic;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [investmentAssistantContinuingFlow, setInvestmentAssistantContinuingFlow] = useState(() => hasReturnToChat());
  const [investmentAssistantOpen, setInvestmentAssistantOpen] = useState(investmentAssistantContinuingFlow);
  const [investmentAssistantResumeSessionId, setInvestmentAssistantResumeSessionId] = useState<string | undefined>(() => getResumeSessionId());
  const [embeddedTopicAssistantFullscreen, setEmbeddedTopicAssistantFullscreen] = useState(false);

  async function openEmbeddedTopicAssistant(
    topicIdToOpen: string,
    topic?: ResearchTopic,
    restoreSession = true,
  ) {
    if (restoreSession) {
      const restoredState = getResearchTopicChatState(topicIdToOpen);
      if (!restoredState.restored) {
        try {
          const result = await listChatSessions(topicIdToOpen);
          setResearchTopicChatState(topicIdToOpen, result.items[0]?.id);
        } catch {
          setResearchTopicChatState(topicIdToOpen, undefined);
        }
      }
    } else {
      startFreshResearchTopicAssistant(topicIdToOpen);
    }
    setEmbeddedTopicAssistant((current) => (
      current?.topicId === topicIdToOpen
        ? { topicId: topicIdToOpen, topic: topic ?? current.topic }
        : { topicId: topicIdToOpen, topic }
    ));
    setEmbeddedTopicAssistantFullscreen(false);
    setInvestmentAssistantContinuingFlow(true);
    setTopicAssistantOpen(true);
    setInvestmentAssistantOpen(true);
  }

  const handleInvestmentAssistantClose = () => {
    setInvestmentAssistantOpen(false);
    setInvestmentAssistantContinuingFlow(false);
    setInvestmentAssistantResumeSessionId(getResumeSessionId());
  };
  const handleInvestmentAssistantOpen = () => {
    setInvestmentAssistantContinuingFlow(false);
    const assistantMode = getLastInvestmentAssistantMode();
    if (assistantMode?.mode === 'topic') {
      setLastResearchTopicId(assistantMode.topicId);
      void openEmbeddedTopicAssistant(assistantMode.topicId);
      return;
    }
    setInvestmentAssistantOpen(true);
  };
  const [recordOpen, setRecordOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [actionNote, setActionNote] = useState<NoteSummary | null>(null);
  const [showActionSheet, setShowActionSheet] = useState(false);
  const [actionMenuPosition, setActionMenuPosition] = useState<{
    left: number;
    top: number;
    arrowTop: number;
    placement: 'left' | 'right';
  } | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filterSelection, setFilterSelection] = useState<FilterSelection>({
    noteType: 'all',
    sortBy: 'updatedAt',
    sortDirection: 'desc',
  });

  const requestVersionRef = useRef(0);
  const topicDropdownRef = useRef<HTMLDivElement | null>(null);
  useMobileViewportHeight(active && (showActionSheet || showDeleteConfirm));
  usePageScrollLock(active && showActionSheet);

  const closeActionSheet = () => {
    setShowActionSheet(false);
    setActionMenuPosition(null);
    setActionError(null);
  };

  const openActionSheet = (note: NoteSummary, anchor: HTMLButtonElement) => {
    const rect = anchor.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportHeight = viewport?.height ?? window.innerHeight;
    const viewportWidth = viewport?.width ?? window.innerWidth;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportLeft = viewport?.offsetLeft ?? 0;
    const anchorLeft = rect.left - viewportLeft;
    const anchorRight = rect.right - viewportLeft;
    const anchorCenterY = rect.top - viewportTop + rect.height / 2;
    const placement = anchorLeft >= LIST_ACTION_MENU_WIDTH + LIST_ACTION_MENU_GAP + 8
      ? 'left'
      : 'right';
    const desiredTop = anchorCenterY - LIST_ACTION_MENU_HEIGHT + 24;
    const top = Math.max(8, Math.min(desiredTop, viewportHeight - LIST_ACTION_MENU_HEIGHT - 8));
    const desiredLeft = placement === 'left'
      ? anchorLeft - LIST_ACTION_MENU_WIDTH - LIST_ACTION_MENU_GAP
      : anchorRight + LIST_ACTION_MENU_GAP;
    const left = Math.max(8, Math.min(desiredLeft, viewportWidth - LIST_ACTION_MENU_WIDTH - 8));
    const arrowTop = Math.max(14, Math.min(anchorCenterY - top, LIST_ACTION_MENU_HEIGHT - 14));

    setActionNote(note);
    setActionMenuPosition({ left, top, arrowTop, placement });
    setActionError(null);
    setShowActionSheet(true);
  };

  const handleCopy = async () => {
    if (!actionNote) return;
    const text = [actionNote.title, actionNote.contentMarkdown].filter(Boolean).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      closeActionSheet();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '复制失败');
    }
  };

  const handleDelete = () => {
    setShowActionSheet(false);
    setActionError(null);
    setShowDeleteConfirm(true);
  };

  const executeDelete = async () => {
    if (!actionNote) return;
    setShowDeleteConfirm(false);
    setDeleting(true);
    try {
      await deleteNote(actionNote.id);
      setNotes((current) => current.filter((note) => note.id !== actionNote.id));
      setTotal((current) => Math.max(0, current - 1));
      setAllNotesTotal((current) => Math.max(0, current - 1));
      if (actionNote.noteType === 'voice') {
        setVoiceTotal((current) => Math.max(0, current - 1));
      } else {
        setTextTotal((current) => Math.max(0, current - 1));
      }
      setActionNote(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '删除失败');
      setShowActionSheet(true);
    } finally {
      setDeleting(false);
    }
  };

  const loadNotes = useCallback(() => {
    const requestVersion = ++requestVersionRef.current;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setLoadMoreError(null);
    if (emptyTopicView) {
      setTotal(0);
      setVoiceTotal(0);
      setTextTotal(0);
      setNotes([]);
      setLoading(false);
      return;
    }
    const request = topicId
      ? listResearchTopicNotes(topicId, PAGE_SIZE, 0)
      : fetchNotes(PAGE_SIZE, 0, filterSelection);
    request
      .then((data) => {
        if (requestVersion !== requestVersionRef.current) return;
        setTotal(data.total ?? 0);
        if (!topicId) setAllNotesTotal(data.total ?? 0);
        const mapped = (data.items ?? []).map(mapNoteSummary);
        if (topicId) {
          setVoiceTotal(mapped.filter((note) => note.noteType === 'voice').length);
          setTextTotal(mapped.filter((note) => note.noteType === 'text').length);
        } else {
          const totals = data as { voiceTotal?: number; textTotal?: number };
          setVoiceTotal(totals.voiceTotal ?? 0);
          setTextTotal(totals.textTotal ?? 0);
        }
        setNotes(mapped);
      })
      .catch((err) => {
        if (requestVersion !== requestVersionRef.current) return;
        setError(err instanceof Error ? err.message : '加载失败');
      })
      .finally(() => {
        if (requestVersion === requestVersionRef.current) setLoading(false);
      });
  }, [emptyTopicView, filterSelection, topicId]);

  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const topicFilteredNotes = topicNotesMode
    ? notes
      .filter((note) => filterSelection.noteType === 'all' || note.noteType === filterSelection.noteType)
      .sort((left, right) => {
        const leftTime = new Date(left[filterSelection.sortBy]).getTime();
        const rightTime = new Date(right[filterSelection.sortBy]).getTime();
        return filterSelection.sortDirection === 'asc' ? leftTime - rightTime : rightTime - leftTime;
      })
    : notes;
  const listTotal = topicNotesMode
    ? filterSelection.noteType === 'all' ? total : topicFilteredNotes.length
    : filterSelection.noteType === 'voice'
      ? voiceTotal
      : filterSelection.noteType === 'text'
        ? textTotal
        : total;
  const hasMore = notes.length < (topicNotesMode ? total : listTotal);

  const handleLoadMore = useCallback(() => {
    if (loadingMore || notes.length >= (topicNotesMode ? total : listTotal)) return;

    const requestVersion = requestVersionRef.current;
    setLoadingMore(true);
    setLoadMoreError(null);
    const request = topicId
      ? listResearchTopicNotes(topicId, PAGE_SIZE, notes.length)
      : fetchNotes(PAGE_SIZE, notes.length, filterSelection);
    request
      .then((data) => {
        if (requestVersion !== requestVersionRef.current) return;
        const mapped = (data.items ?? []).map(mapNoteSummary);
        setNotes((prev) => [...prev, ...mapped]);
        setTotal(data.total ?? 0);
        if (topicId) {
          setVoiceTotal((current) => current + mapped.filter((note) => note.noteType === 'voice').length);
          setTextTotal((current) => current + mapped.filter((note) => note.noteType === 'text').length);
        } else {
          const totals = data as { voiceTotal?: number; textTotal?: number };
          setVoiceTotal(totals.voiceTotal ?? 0);
          setTextTotal(totals.textTotal ?? 0);
        }
      })
      .catch((err) => {
        if (requestVersion !== requestVersionRef.current) return;
        setLoadMoreError(err instanceof Error ? err.message : '加载更多失败，请重试');
      })
      .finally(() => {
        if (requestVersion === requestVersionRef.current) setLoadingMore(false);
      });
  }, [filterSelection, listTotal, loadingMore, notes.length, topicId, topicNotesMode]);

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || loading || !hasMore || loadMoreError) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          handleLoadMore();
        }
      },
      { rootMargin: '160px 0px' },
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [handleLoadMore, hasMore, loadMoreError, loading]);

  useEffect(() => {
    if (consumeReturnToChat()) {
      setInvestmentAssistantContinuingFlow(true);
      setInvestmentAssistantResumeSessionId(getResumeSessionId());
      setInvestmentAssistantOpen(true);
      return;
    }

    // Auto-open InvestmentAssistantSheet when returning from note selection
    const scopeKeys = [INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY, ...INVESTMENT_ASSISTANT_LEGACY_SCOPE_STORAGE_KEYS];
    const scopeKey = scopeKeys.find((key) => sessionStorage.getItem(key));
    const stored = scopeKey ? sessionStorage.getItem(scopeKey) : null;
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        if (parsed.shouldOpen) {
          // Clear the flag but keep the selection data
          sessionStorage.setItem(INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY, JSON.stringify({
            ...parsed,
            shouldOpen: false,
          }));
          setInvestmentAssistantOpen(true);
        }
      } catch {
        sessionStorage.removeItem(INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY);
        INVESTMENT_ASSISTANT_LEGACY_SCOPE_STORAGE_KEYS.forEach((key) => sessionStorage.removeItem(key));
      }
    }
  }, [location.key]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  useEffect(() => {
    if (!topicNotesMode) return;
    let cancelled = false;
    fetchNotes(1, 0)
      .then((result) => {
        if (!cancelled) setAllNotesTotal(result.total ?? 0);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [topicNotesMode]);

  const refreshTopics = useCallback(() => {
    let cancelled = false;
    setTopicsLoading(true);
    setTopicsError(null);
    const request = listResearchTopics()
      .then((result) => {
        if (!cancelled) setTopics(result.items);
        return result;
      })
      .catch((reason) => {
        if (!cancelled) {
          setTopics([]);
          setTopicsError(reason instanceof Error ? reason.message : '专题加载失败');
        }
        return { items: [] as ResearchTopic[] };
      })
      .finally(() => {
        if (!cancelled) setTopicsLoading(false);
      });
    return {
      request,
      cancel: () => {
        cancelled = true;
      },
    };
  }, []);

  useEffect(() => {
    const refresh = refreshTopics();
    return refresh.cancel;
  }, [refreshTopics]);

  useEffect(() => {
    if (!topicDropdownOpen) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!topicDropdownRef.current?.contains(event.target as Node)) {
        setTopicDropdownOpen(false);
        setActiveActionTopicId(null);
      }
    };
    document.addEventListener('pointerdown', closeOnOutsidePress);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePress);
  }, [topicDropdownOpen]);

  useEffect(() => {
    if (!topicId) {
      setActiveTopic(null);
      setTopicAssistantOpen(false);
      return;
    }

    let cancelled = false;
    fetchResearchTopic(topicId)
      .then((topic) => {
        if (!cancelled) {
          setActiveTopic(topic);
          setLastResearchTopicId(topic.id);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setActiveTopic(null);
          navigate(routes.notes, { replace: true });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [navigate, topicId]);

  useEffect(() => {
    if (topicId && (shouldOpenTopicAssistant || topicAssistantFullscreen)) {
      setEmbeddedTopicAssistant(null);
      setTopicAssistantOpen(true);
    }
  }, [shouldOpenTopicAssistant, topicAssistantFullscreen, topicId]);

  const filteredNotes = topicFilteredNotes;
  const topicOverlayOpen = topicEditor !== null || topicAssistantOpen || deleteTopicTarget !== null;
  const pageContentInert = investmentAssistantOpen || overviewOpen || topicOverlayOpen;

  const selectTopic = (selectedTopicId: string) => {
    setLastResearchTopicId(selectedTopicId);
    setFilterSelection((current) => ({ ...current, noteType: 'all' }));
    setTopicDropdownOpen(false);
    setActiveActionTopicId(null);
    if (selectedTopicId !== topicId) navigate(routes.topicNotes(selectedTopicId));
  };

  const openLastTopic = () => {
    if (topics.length === 0) {
      navigate(routes.emptyTopicNotes);
      return;
    }
    const lastTopicId = getLastResearchTopicId();
    const target = topics.find((topic) => topic.id === lastTopicId)
      ?? topics.find((topic) => topic.id === topicId)
      ?? topics[0];
    if (target) selectTopic(target.id);
  };

  const executeTopicDelete = async () => {
    if (!deleteTopicTarget) return;
    const target = deleteTopicTarget;
    setDeleteTopicTarget(null);
    setDeletingTopicId(target.id);
    try {
      await deleteResearchTopic(target.id);
      clearResearchTopicResumeState(target.id);
      setTopics((current) => current.filter((topic) => topic.id !== target.id));
      setActiveActionTopicId(null);
      if (topicId === target.id) {
        setActiveTopic(null);
        navigate(routes.notes);
      }
    } catch (reason) {
      setTopicsError(reason instanceof Error ? reason.message : '专题删除失败');
      setTopicDropdownOpen(true);
    } finally {
      setDeletingTopicId(null);
    }
  };

  const closeTopicAssistant = () => {
    setTopicAssistantOpen(false);
    if (embeddedTopicAssistant && !routedTopicAssistant) return;
    if (assistantReturn?.surface === 'sheet') {
      navigate(assistantReturn.path || routes.notes, { replace: true });
      return;
    }
    if (assistantReturn?.surface === 'page') {
      navigate(routes.assistant, { replace: true });
      return;
    }
    if (shouldOpenTopicAssistant && topicId) {
      navigate(routes.topicNotes(topicId), { replace: true });
    }
  };

  const closeEmbeddedTopicAssistant = () => {
    if (embeddedTopicAssistant) {
      setLastInvestmentAssistantModeTopic(embeddedTopicAssistant.topicId);
    }
    setEmbeddedTopicAssistantFullscreen(false);
    setTopicAssistantOpen(false);
    setInvestmentAssistantOpen(false);
    setInvestmentAssistantContinuingFlow(false);
  };

  const exitTopicAssistantMode = () => {
    setLastInvestmentAssistantModeGeneral();
    if (embeddedTopicAssistant && !routedTopicAssistant) {
      setEmbeddedTopicAssistantFullscreen(false);
      setInvestmentAssistantContinuingFlow(true);
      setTopicAssistantOpen(false);
      return;
    }
    setTopicAssistantOpen(false);
    if (assistantReturn?.surface === 'page') {
      navigate(routes.assistant, { replace: true });
      return;
    }
    markReturnToChat();
    navigate(
      assistantReturn?.surface === 'sheet'
        ? assistantReturn.path || routes.notes
        : topicId
          ? routes.topicNotes(topicId)
          : routes.notes,
      { replace: true },
    );
  };

  const openGeneralHistorySession = (sessionId: string) => {
    clearAssistantSnapshot();
    persistResumeSessionId(sessionId);
    setInvestmentAssistantResumeSessionId(sessionId);
    setLastInvestmentAssistantModeGeneral();
    if (routedTopicAssistant) {
      setTopicAssistantOpen(false);
      navigate(routes.assistant, { replace: true });
      return;
    }
    setEmbeddedTopicAssistantFullscreen(false);
    setInvestmentAssistantContinuingFlow(true);
    setInvestmentAssistantOpen(true);
    setTopicAssistantOpen(false);
  };

  return (
    <main
      className="notes-page"
      hidden={!active}
      aria-hidden={!active}
      style={{ display: active ? undefined : 'none' }}
    >
      <header className="notes-header" inert={pageContentInert}>
        <button
          className="notes-menu-button"
          type="button"
          aria-label="打开概览菜单"
          aria-expanded={overviewOpen}
          aria-controls="notes-overview-drawer"
          onClick={() => setOverviewOpen(true)}
        >
          <NotesMenuIcon />
        </button>
        <a
          className="search-bar search-entry"
          href={topicId ? routes.topicNoteSearch(topicId) : routes.noteSearch}
          aria-label={topicId ? `搜索专题“${activeTopic?.name ?? ''}”下的笔记` : '搜索笔记'}
        >
          <Search size={16} strokeWidth={2.5} />
          <span className="search-placeholder">
            {topicId && activeTopic ? `搜索「${activeTopic.name}」` : '搜索笔记'}
          </span>
        </a>
      </header>

      <section className="stats-strip" inert={pageContentInert}>
        <button
          className={`stat-card ${!topicNotesMode ? 'active' : ''}`}
          type="button"
          onClick={() => {
            setFilterSelection((prev) => ({ ...prev, noteType: 'all' }));
            if (topicNotesMode) {
              if (topicId) setLastResearchTopicId(topicId);
              navigate(routes.notes);
            }
          }}
          aria-pressed={!topicNotesMode}
        >
          <span className="stat-number">{topicNotesMode ? allNotesTotal : total}</span>
          <span className="stat-label">笔记总数</span>
        </button>
        <button
          className={`stat-card stat-card-topic ${topicNotesMode ? 'active' : ''}`}
          type="button"
          onClick={openLastTopic}
          aria-pressed={topicNotesMode}
          aria-label={`专题研究：${topics.length}`}
        >
          <span className="stat-number">{topics.length}</span>
          <span className="stat-label">专题研究</span>
        </button>
      </section>

      <section className="notes-list-section" inert={pageContentInert}>
        <div className="list-title-row">
          <div className={`topic-notes-dropdown${topicDropdownOpen ? ' open' : ''}`} ref={topicDropdownRef}>
            <h2 className="list-title">
              <button
                className="topic-notes-dropdown-trigger"
                type="button"
                aria-label={`切换笔记专题：${activeTopic?.name ?? '笔记列表'}`}
                aria-expanded={topicDropdownOpen}
                aria-controls="topic-notes-dropdown-panel"
                onClick={() => {
                  setTopicDropdownOpen((current) => !current);
                  setActiveActionTopicId(null);
                }}
              >
                <span className="topic-notes-dropdown-title">
                  {activeTopic ? `${activeTopic.name}的笔记列表` : '笔记列表'}
                </span>
                <span className="list-count">({listTotal})</span>
                <ChevronDown size={19} strokeWidth={2.6} aria-hidden="true" />
              </button>
            </h2>

            {topicDropdownOpen && (
              <div
                className="topic-notes-dropdown-panel"
                id="topic-notes-dropdown-panel"
                role="menu"
                aria-label="切换专题"
                onClick={(event) => event.stopPropagation()}
              >
                {topicsLoading && (
                  <div className="topic-notes-dropdown-state"><Loader2 className="spin" size={18} />正在加载专题…</div>
                )}
                {!topicsLoading && topicsError && (
                  <button
                    className="topic-notes-dropdown-state retry"
                    type="button"
                    onClick={() => {
                      const refresh = refreshTopics();
                      void refresh.request;
                    }}
                  >
                    {topicsError}，点击重试
                  </button>
                )}
                {!topicsLoading && !topicsError && topics.map((topic) => (
                  <div
                    className={`topic-notes-dropdown-item${topic.id === topicId ? ' selected' : ''}${activeActionTopicId === topic.id ? ' menu-open' : ''}`}
                    key={topic.id}
                  >
                    <button
                      className="topic-notes-dropdown-select"
                      type="button"
                      role="menuitem"
                      onClick={() => selectTopic(topic.id)}
                      aria-label={`切换专题：${topic.name}`}
                    >
                      <strong>{topic.name}</strong>
                      <small>{topic.tags.length > 0 ? topic.tags.join(' · ') : '暂无有效标签'}</small>
                    </button>
                    <button
                      className="topic-notes-dropdown-more"
                      type="button"
                      aria-label={`专题操作：${topic.name}`}
                      aria-expanded={activeActionTopicId === topic.id}
                      disabled={deletingTopicId === topic.id}
                      onClick={() => setActiveActionTopicId((current) => current === topic.id ? null : topic.id)}
                    >
                      {deletingTopicId === topic.id
                        ? <Loader2 className="spin" size={20} />
                        : <MoreVertical size={22} strokeWidth={2.5} />}
                    </button>
                    {activeActionTopicId === topic.id && (
                      <div className="topic-notes-dropdown-actions" role="menu" aria-label={`${topic.name}的操作`}>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setActiveActionTopicId(null);
                            setTopicEditor(topic);
                          }}
                        >
                          <Pencil size={16} />编辑专题
                        </button>
                        <button
                          className="danger"
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setActiveActionTopicId(null);
                            setDeleteTopicTarget(topic);
                          }}
                        >
                          <Trash2 size={16} />删除专题
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                <button
                  className="topic-notes-dropdown-create"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopicDropdownOpen(false);
                    setTopicEditor('create');
                  }}
                >
                  <Plus size={20} strokeWidth={2.4} />新建专题
                </button>
              </div>
            )}
          </div>
          <button className="filter-button" aria-label="筛选" onClick={() => setFilterOpen(true)}>
            <SlidersHorizontal size={18} strokeWidth={2.5} />
          </button>
        </div>

        {activeTopic && activeTopic.tags.length > 0 && (
          <div className="topic-note-list-tags" aria-label={`${activeTopic.name}的专题标签`}>
            {activeTopic.tags.map((tag) => <span key={tag}>{tag}</span>)}
          </div>
        )}

        {loading && (
          <div className="state-box">
            <Loader2 className="spin" size={24} />
            <span>加载笔记中...</span>
          </div>
        )}

        {!loading && error && (
          <div className="state-box error">
            <span>加载失败：{error}</span>
          </div>
        )}

        {!loading && !error && filteredNotes.length === 0 && (
          <div className="state-box">
            <span>暂无笔记</span>
            <p className="empty-hint">
              {activeTopic
                ? '当前专题标签下暂无笔记。'
                : emptyTopicView
                  ? '还没有专题，先新建专题。'
                  : '点击下方“文字”或“录音”开始创建。'}
            </p>
          </div>
        )}

        {!loading && !error && filteredNotes.length > 0 && (
          <div className="notes-list">
            {filteredNotes.map((note) => (
              <article key={note.id} className="note-card">
                <a
                  className="note-card-link"
                  href={topicId
                    ? `${routes.noteDetail(note.id)}?from=topic&topicId=${encodeURIComponent(topicId)}`
                    : routes.noteDetail(note.id)}
                >
                  <h3 className="note-title">{note.title}</h3>
                  <p className="note-summary">{note.summary}</p>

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
                <button
                  className="note-more"
                  type="button"
                  aria-label={`更多操作：${note.title}`}
                  onClick={(event) => openActionSheet(note, event.currentTarget)}
                >
                  <MoreHorizontal size={18} />
                </button>
              </article>
            ))}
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

      <nav className="bottom-actions" inert={pageContentInert}>
        <button
          className="bottom-action"
          aria-label="投资助手"
          onClick={handleInvestmentAssistantOpen}
          type="button"
        >
          <img className="avatar" src={investmentAssistantAvatar} alt="" aria-hidden="true" />
          <span>投资助手</span>
        </button>

        <button
          className="bottom-action record"
          aria-label="录音"
          onClick={() => setRecordOpen(true)}
          type="button"
        >
          <span className="action-ring record">
            <Mic size={24} strokeWidth={2.5} />
            <span className="record-label">录音</span>
          </span>
        </button>

        <button
          className="bottom-action"
          aria-label="文字"
          onClick={() => setEditorOpen(true)}
          type="button"
        >
          <span className="action-icon">
            <PenLine size={20} strokeWidth={2.5} />
          </span>
          <span>文字</span>
        </button>
      </nav>

      {editorOpen && (
        <NoteEditorSheet
          open
          onClose={() => setEditorOpen(false)}
          onCreated={loadNotes}
        />
      )}

      <InvestmentAssistantSheet
        open={investmentAssistantOpen}
        fullscreen={embeddedTopicAssistantFullscreen}
        continuingFlow={investmentAssistantContinuingFlow}
        onClose={handleInvestmentAssistantClose}
        embeddedSurfaceActive={Boolean(embeddedTopicAssistant && topicAssistantOpen)}
        onEmbeddedSurfaceClose={closeEmbeddedTopicAssistant}
        embeddedSurface={embeddedTopicAssistant ? (
          <ResearchTopicSheetFlow
            open={investmentAssistantOpen && topicAssistantOpen}
            fullscreen={embeddedTopicAssistantFullscreen}
            embedded
            initialView="assistant"
            initialTopicId={embeddedTopicAssistant.topicId}
            initialTopic={embeddedTopicAssistant.topic}
            onExpandFullscreen={() => setEmbeddedTopicAssistantFullscreen(true)}
            onExitTopicMode={exitTopicAssistantMode}
            onSelectGeneralSession={openGeneralHistorySession}
            onClose={closeEmbeddedTopicAssistant}
          />
        ) : undefined}
        onOpenTopic={(topicIdToOpen, topic) => {
          void openEmbeddedTopicAssistant(topicIdToOpen, topic, false);
        }}
        resumeSessionId={investmentAssistantResumeSessionId}
      />

      {topicEditor === 'create' && (
        <ResearchTopicCreatePage
          fullscreen={false}
          allowFullscreen={false}
          presentation="dialog"
          onExpandFullscreen={() => undefined}
          onClose={() => setTopicEditor(null)}
          onBack={() => setTopicEditor(null)}
          onCreated={(createdTopicId) => {
            setTopicEditor(null);
            const refresh = refreshTopics();
            void refresh.request;
            setLastResearchTopicId(createdTopicId);
            navigate(routes.topicNotes(createdTopicId));
          }}
        />
      )}

      {topicEditor !== null && topicEditor !== 'create' && (
        <ResearchTopicCreatePage
          fullscreen={false}
          allowFullscreen={false}
          presentation="dialog"
          topic={topicEditor}
          onExpandFullscreen={() => undefined}
          onClose={() => setTopicEditor(null)}
          onBack={() => setTopicEditor(null)}
          onUpdated={(updatedTopic) => {
            setTopics((current) => current.map((topic) => topic.id === updatedTopic.id ? updatedTopic : topic));
            if (updatedTopic.id === topicId) setActiveTopic(updatedTopic);
            setTopicEditor(null);
          }}
        />
      )}

      {routedTopicAssistant && topicId && (
        <ResearchTopicSheetFlow
          open={topicAssistantOpen}
          fullscreen={topicAssistantFullscreen}
          initialView="assistant"
          initialTopicId={topicId}
          onExpandFullscreen={() => {
            navigate(routes.topicAssistant(topicId, true), { state: location.state });
          }}
          onExitTopicMode={exitTopicAssistantMode}
          onSelectGeneralSession={openGeneralHistorySession}
          onClose={closeTopicAssistant}
        />
      )}

      <RecordSheet
        open={recordOpen}
        onClose={() => setRecordOpen(false)}
        onCreated={loadNotes}
      />

      <FilterSheet
        open={filterOpen}
        selection={filterSelection}
        onChange={setFilterSelection}
        onClose={() => setFilterOpen(false)}
      />

      <NotesOverviewDrawer
        open={overviewOpen}
        fallbackTotal={total}
        onClose={() => setOverviewOpen(false)}
      />

      {showActionSheet && actionNote && actionMenuPosition && (
        <NoteActionSheet
          noteId={actionNote.id}
          noteTitle={actionNote.title}
          deleting={deleting}
          error={actionError}
          variant="list"
          listPosition={actionMenuPosition}
          onClose={closeActionSheet}
          onCopy={handleCopy}
          onDelete={handleDelete}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleteTopicTarget)}
        onConfirm={() => void executeTopicDelete()}
        onCancel={() => setDeleteTopicTarget(null)}
      >
        确定要删除专题“<span className="confirm-note-title">{deleteTopicTarget?.name}</span>”吗？
      </ConfirmDialog>

      <ConfirmDialog
        open={showDeleteConfirm && Boolean(actionNote)}
        onConfirm={executeDelete}
        onCancel={() => {
          setShowDeleteConfirm(false);
          setActionNote(null);
        }}
      >
        确定要删除笔记 <span className="confirm-note-title">{actionNote?.title}</span> 吗？
      </ConfirmDialog>
    </main>
  );
}
