import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Mic,
  MoreVertical,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  deleteResearchTopic,
  listResearchTopicNotes,
  listResearchTopics,
  type ResearchTopic,
} from '../api/research-topics';
import type { Note } from '../api/notes';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ResearchTopicSheetFlow } from '../components/ResearchTopicSheetFlow';
import { ResearchTopicCreatePage } from './ResearchTopicCreatePage';
import { routes } from '../routes';
import { buildNotePreview } from '../utils/note-preview';
import { formatUpdatedDateLabel } from '../utils/time';
import { clearResearchTopicResumeState, getLastResearchTopicId } from '../utils/research-topic-chat-state';
import { markReturnToChat } from '../utils/chunk-jump';
import investmentAssistantAvatar from '../assets/investment-assistant-avatar.png';

interface TopicResearchManagementPageProps {
  active?: boolean;
}

type TopicNotesState = {
  loading: boolean;
  error: string | null;
  total: number;
  items: Note[];
};

type ResearchAssistantReturnState = {
  researchAssistantReturn?: {
    surface: 'sheet' | 'page';
    path: string;
  };
};

export function TopicResearchManagementPage({ active = true }: TopicResearchManagementPageProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const searchParams = new URLSearchParams(location.search);
  const requestedTopicId = searchParams.get('topicId')?.trim() || undefined;
  const researchFullscreen = searchParams.get('fullscreen') === '1';
  const assistantReturn = (location.state as ResearchAssistantReturnState | null)?.researchAssistantReturn;
  const [topics, setTopics] = useState<ResearchTopic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedTopicId, setExpandedTopicId] = useState<string | null>(null);
  const [notesByTopic, setNotesByTopic] = useState<Record<string, TopicNotesState>>({});
  const [editingTopic, setEditingTopic] = useState<ResearchTopic | 'create' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ResearchTopic | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [researchOpen, setResearchOpen] = useState(Boolean(requestedTopicId));
  const [researchTopicId, setResearchTopicId] = useState<string | undefined>(() => requestedTopicId ?? getLastResearchTopicId());
  const [invalidatedTopicId, setInvalidatedTopicId] = useState<string | undefined>();
  const [activeActionTopicId, setActiveActionTopicId] = useState<string | null>(null);
  const assistantReturnPendingRef = useRef(false);

  const loadTopics = useCallback(() => {
    setLoading(true);
    setError(null);
    return listResearchTopics()
      .then((result) => setTopics(result.items))
      .catch((reason) => setError(reason instanceof Error ? reason.message : '专题加载失败'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    void loadTopics();
  }, [loadTopics]);

  useEffect(() => {
    if (requestedTopicId) setResearchTopicId(requestedTopicId);
    if (requestedTopicId || researchFullscreen) setResearchOpen(true);
  }, [requestedTopicId, researchFullscreen]);

  useLayoutEffect(() => {
    if (!assistantReturnPendingRef.current || location.pathname === routes.topicResearch) return;
    assistantReturnPendingRef.current = false;
    setResearchOpen(false);
  }, [location.pathname]);

  const closeResearch = () => {
    if (assistantReturn?.surface === 'sheet') {
      markReturnToChat();
      assistantReturnPendingRef.current = true;
      navigate(assistantReturn.path || routes.notes, { replace: true });
      return;
    }
    if (assistantReturn?.surface === 'page') {
      assistantReturnPendingRef.current = true;
      navigate(routes.assistant, { replace: true });
      return;
    }
    setResearchOpen(false);
    if (requestedTopicId || researchFullscreen) navigate(routes.topicResearch, { replace: true });
  };

  const openResearchAssistant = () => {
    setResearchOpen(true);
  };

  const toggleTopic = (topicId: string) => {
    if (expandedTopicId === topicId) {
      setExpandedTopicId(null);
      return;
    }
    setExpandedTopicId(topicId);
    if (notesByTopic[topicId]) return;

    setNotesByTopic((current) => ({
      ...current,
      [topicId]: { loading: true, error: null, total: 0, items: [] },
    }));
    listResearchTopicNotes(topicId)
      .then((result) => {
        setNotesByTopic((current) => ({
          ...current,
          [topicId]: { loading: false, error: null, total: result.total, items: result.items },
        }));
      })
      .catch((reason) => {
        setNotesByTopic((current) => ({
          ...current,
          [topicId]: {
            loading: false,
            error: reason instanceof Error ? reason.message : '专题研究加载失败',
            total: 0,
            items: [],
          },
        }));
      });
  };

  const executeDelete = async () => {
    if (!deleteTarget) return;
    const topic = deleteTarget;
    setDeleteTarget(null);
    setDeleting(true);
    setError(null);
    try {
      await deleteResearchTopic(topic.id);
      clearResearchTopicResumeState(topic.id);
      setInvalidatedTopicId(topic.id);
      setTopics((current) => current.filter((item) => item.id !== topic.id));
      setExpandedTopicId((current) => current === topic.id ? null : current);
      setNotesByTopic((current) => {
        const next = { ...current };
        delete next[topic.id];
        return next;
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '专题删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const pageContentInert = researchOpen || editingTopic !== null || deleteTarget !== null;

  return (
    <main
      className="topic-research-management-page"
      hidden={!active}
      aria-hidden={!active}
      style={{ display: active ? undefined : 'none' }}
    >
      <div
        className="topic-research-management-content"
        inert={pageContentInert}
        onClick={() => setActiveActionTopicId(null)}
      >
        <header className="topic-research-management-header">
          <Link className="topic-research-back" to={routes.notes} aria-label="返回笔记">
            <ArrowLeft size={21} strokeWidth={2.2} />
          </Link>
          <div className="topic-research-title">
            <h1>研究专题</h1>
            <p>沉淀研究方向，持续聚合相关笔记</p>
          </div>
        </header>

        <section className="topic-research-management-body">
          <div className="topic-management-section-heading">
            <h2>我的专题</h2>
            <button type="button" onClick={() => setEditingTopic('create')}>
              <Plus size={19} strokeWidth={2.1} />
              <span>新建专题</span>
            </button>
          </div>

          {loading && <div className="topic-management-state"><Loader2 className="spin" />正在加载专题…</div>}
          {!loading && error && <div className="topic-management-state error">{error}</div>}
          {!loading && !error && topics.length === 0 && (
            <div className="topic-management-empty">
              <strong>还没有专题</strong>
              <p>新建专题后，可按标签自动聚合相关笔记。</p>
              <button type="button" onClick={() => setEditingTopic('create')}><Plus size={18} />新增专题</button>
            </div>
          )}

          <div className="topic-management-list">
            {topics.map((topic) => {
              const expanded = expandedTopicId === topic.id;
              const topicNotes = notesByTopic[topic.id];
              return (
                <article
                  className={`topic-management-card${expanded ? ' expanded' : ''}${activeActionTopicId === topic.id ? ' menu-open' : ''}`}
                  key={topic.id}
                >
                  <div className="topic-management-card-header">
                    <button
                      className="topic-management-card-toggle"
                      type="button"
                      onClick={() => toggleTopic(topic.id)}
                      aria-expanded={expanded}
                      aria-label={`${expanded ? '收起' : '展开'}专题：${topic.name}`}
                    >
                      <span className="topic-management-card-copy">
                        <strong>{topic.name}</strong>
                        <span className="topic-management-card-tags">
                          <span className="topic-management-card-tag-list">
                            {topic.tags.length > 0
                              ? topic.tags.map((tag) => <small key={tag}>{tag}</small>)
                              : <small>暂无有效标签</small>}
                          </span>
                          {expanded && (
                            <small className="topic-management-card-note-count">
                              {topicNotes?.loading || !topicNotes ? '统计中' : `${topicNotes.total} 篇`}
                            </small>
                          )}
                        </span>
                      </span>
                      <span className="topic-management-card-chevron" aria-hidden="true">
                        {expanded
                          ? <ChevronDown size={18} strokeWidth={2.2} />
                          : <ChevronRight size={18} strokeWidth={2.2} />}
                      </span>
                    </button>
                    <div className="topic-management-card-actions">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setActiveActionTopicId((current) => current === topic.id ? null : topic.id);
                        }}
                        aria-label={`专题操作：${topic.name}`}
                        aria-expanded={activeActionTopicId === topic.id}
                      >
                        <MoreVertical size={19} />
                      </button>
                      {activeActionTopicId === topic.id && (
                        <div
                          className="topic-management-action-menu"
                          role="menu"
                          aria-label={`${topic.name}的操作`}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setActiveActionTopicId(null);
                              setEditingTopic(topic);
                            }}
                            aria-label={`编辑专题：${topic.name}`}
                          >
                            <Pencil size={16} />
                            <span>编辑专题</span>
                          </button>
                          <button
                            className="danger"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setActiveActionTopicId(null);
                              setDeleteTarget(topic);
                            }}
                            aria-label={`删除专题：${topic.name}`}
                            disabled={deleting}
                          >
                            <Trash2 size={16} />
                            <span>删除专题</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {expanded && (
                    <div className="topic-management-notes" aria-label={`${topic.name}的笔记列表`}>
                      {topicNotes?.loading && <div className="topic-management-notes-state"><Loader2 className="spin" />加载笔记中…</div>}
                      {topicNotes?.error && <div className="topic-management-notes-state error">{topicNotes.error}</div>}
                      {topicNotes && !topicNotes.loading && !topicNotes.error && topicNotes.items.length === 0 && (
                        <div className="topic-management-notes-state">当前标签下暂无笔记</div>
                      )}
                      {topicNotes && !topicNotes.loading && !topicNotes.error && topicNotes.items.length > 0 && (
                        <>
                          {topicNotes.items.map((note) => (
                            <Link
                              className="topic-management-note"
                              to={`${routes.noteDetail(note.id)}?from=topic-research`}
                              key={note.id}
                            >
                              <span className="topic-management-note-icon">
                                {note.noteType === 'voice' ? <Mic size={16} /> : <FileText size={16} />}
                              </span>
                              <span className="topic-management-note-copy">
                                <strong>{note.title}</strong>
                                <small>{buildNotePreview(note.contentMarkdown, note.summary)}</small>
                              </span>
                              <time>{formatUpdatedDateLabel(note.updatedAt)}</time>
                            </Link>
                          ))}
                        </>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>

      </div>

      {!pageContentInert && (
        <button
          className="topic-research-assistant-fab"
          type="button"
          aria-label="打开专题研究助手"
          title="打开专题研究助手"
          onClick={openResearchAssistant}
        >
          <img src={investmentAssistantAvatar} alt="" aria-hidden="true" />
        </button>
      )}

      {editingTopic !== null && (
        <ResearchTopicCreatePage
          fullscreen
          continuingFlow
          topic={editingTopic === 'create' ? undefined : editingTopic}
          onExpandFullscreen={() => undefined}
          onClose={() => setEditingTopic(null)}
          onBack={() => setEditingTopic(null)}
          onCreated={() => {
            setEditingTopic(null);
            void loadTopics();
          }}
          onUpdated={(updated) => {
            setTopics((current) => current.map((topic) => topic.id === updated.id ? updated : topic));
            setNotesByTopic((current) => {
              const next = { ...current };
              delete next[updated.id];
              return next;
            });
            setExpandedTopicId(null);
            setEditingTopic(null);
          }}
        />
      )}

      <ResearchTopicSheetFlow
        open={researchOpen}
        fullscreen={researchFullscreen}
        initialView="assistant"
        initialTopicId={researchTopicId}
        invalidatedTopicId={invalidatedTopicId}
        onExpandFullscreen={(topicId) => {
          navigate(
            topicId
              ? routes.topicResearchChat(topicId, true)
              : `${routes.topicResearch}?fullscreen=1`,
            { state: location.state },
          );
        }}
        onClose={closeResearch}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onConfirm={() => void executeDelete()}
        onCancel={() => setDeleteTarget(null)}
      >
        确定要删除专题 <span className="confirm-note-title">{deleteTarget?.name}</span> 吗？
      </ConfirmDialog>
    </main>
  );
}
