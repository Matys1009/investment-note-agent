import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Edit3, Loader2, Maximize2, Menu, MessageSquarePlus, MoreVertical, Pin, PinOff, Trash2, X } from 'lucide-react';
import { fetchResearchTopic, type ResearchTopic } from '../api/research-topics';
import { InvestmentAssistantPanel, type InvestmentAssistantSnapshot } from '../components/InvestmentAssistantSheet';
import investmentAssistantAvatar from '../assets/investment-assistant-avatar.png';
import {
  createChatSession,
  deleteChatSession,
  endChatSession,
  listAllChatSessions,
  listChatSessions,
  updateChatSession,
  type ChatSessionSummary,
} from '../api/chat';
import {
  clampSheetHeight,
  getMobileViewportHeight,
  useMobileKeyboardViewportSession,
  useMobileViewportHeight,
} from '../utils/mobile-viewport';
import { usePageScrollLock } from '../utils/page-scroll-lock';
import {
  clearDeletedResearchTopicSessionState,
  getResearchTopicAssistantSnapshot,
  getResearchTopicChatState,
  setLastInvestmentAssistantModeTopic,
  setResearchTopicAssistantSnapshot,
  setResearchTopicChatState,
} from '../utils/research-topic-chat-state';
import { differenceInBeijingCalendarDays } from '../utils/time';
import { buildChatHistoryPreview } from '../utils/chat-history-preview';
import {
  clearDeletedAssistantSessionState,
  setResumeSessionId as persistGeneralResumeSessionId,
  stopActiveAssistantStream,
} from '../utils/chunk-jump';
import {
  AssistantHistoryFilter,
  filterAssistantHistory,
  type AssistantHistoryFilterValue,
} from '../components/AssistantHistoryFilter';

const TOPIC_SUGGESTIONS = [
  '帮我梳理这个专题的核心投资逻辑',
  '从不同投研视角分析这个专题的机会与风险',
];

function formatHistoryTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const days = differenceInBeijingCalendarDays(date);
  if (days === 0) return '今天';
  if (days === 1) return '昨天';
  if (days < 30) return '过去30天';
  return '更早';
}

function sortHistory(items: ChatSessionSummary[]): ChatSessionSummary[] {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}

interface ResearchTopicChatPageProps {
  active?: boolean;
  embedded?: boolean;
  topicId: string;
  initialTopic?: ResearchTopic;
  fullscreen: boolean;
  allowFullscreen?: boolean;
  continuingFlow?: boolean;
  onExpandFullscreen: () => void;
  onBackToTopics: () => void;
  onExitTopicMode?: () => void;
  onSelectGeneralSession?: (sessionId: string) => void;
  onSelectTopic?: (topic: ResearchTopic) => void;
  onTopicUnavailable?: () => void;
  onClose: () => void;
}

export function ResearchTopicChatPage({
  active = true,
  embedded = false,
  topicId,
  initialTopic,
  fullscreen,
  allowFullscreen = true,
  continuingFlow = false,
  onExpandFullscreen,
  onBackToTopics,
  onExitTopicMode,
  onSelectGeneralSession,
  onSelectTopic,
  onTopicUnavailable,
  onClose,
}: ResearchTopicChatPageProps) {
  const [topic, setTopic] = useState<ResearchTopic | null>(initialTopic ?? null);
  const [loading, setLoading] = useState(!initialTopic);
  const [error, setError] = useState<string | null>(null);
  const [restoredChatState] = useState(() => getResearchTopicChatState(topicId));
  const [resumeSessionId, setResumeSessionId] = useState<string | undefined>(restoredChatState.sessionId);
  const [resumeStateReady, setResumeStateReady] = useState(restoredChatState.restored);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<ChatSessionSummary[]>([]);
  const [historyFilter, setHistoryFilter] = useState<AssistantHistoryFilterValue>('all');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [activeMenuSessionId, setActiveMenuSessionId] = useState<string | null>(null);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [updatingSessionId, setUpdatingSessionId] = useState<string | null>(null);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null);
  const [newSessionPending, setNewSessionPending] = useState(false);
  const [newSessionError, setNewSessionError] = useState<string | null>(null);
  const [inputFocused, setInputFocused] = useState(false);
  const [keyboardBackdropVisible, setKeyboardBackdropVisible] = useState(false);
  const keyboardBackdropTimerRef = useRef<number | null>(null);
  const inputFocusViewportHeightRef = useRef(getMobileViewportHeight());
  const openNewSessionRef = useRef<() => void>(() => undefined);
  const activeSessionIdRef = useRef<string | undefined>(restoredChatState.sessionId);
  const newSessionRequestPendingRef = useRef(false);
  const initialAssistantSnapshotRef = useRef(
    getResearchTopicAssistantSnapshot<InvestmentAssistantSnapshot>(topicId),
  );
  const viewportHeight = useMobileViewportHeight(active);
  const renameKeyboardViewportSession = useMobileKeyboardViewportSession(active && renamingSessionId !== null);
  usePageScrollLock(active && !embedded);

  useEffect(() => {
    if (active) return;
    setHistoryOpen(false);
    setActiveMenuSessionId(null);
    setRenamingSessionId(null);
    setInputFocused(false);
    setKeyboardBackdropVisible(false);
  }, [active]);

  useLayoutEffect(() => {
    if (!active || renamingSessionId === null) return;
    renameKeyboardViewportSession.beginSession();
  }, [active, renameKeyboardViewportSession.beginSession, renamingSessionId]);

  const normalSheetHeight = clampSheetHeight(viewportHeight, {
    ratio: 0.88,
    preferredMin: 420,
    hardMin: 320,
    topGap: 12,
  });
  const keyboardVisible = active && inputFocused && viewportHeight < inputFocusViewportHeightRef.current - 80;
  const sheetHeight = keyboardVisible ? viewportHeight : normalSheetHeight;
  const handleClose = () => {
    setLastInvestmentAssistantModeTopic(topicId);
    onClose();
  };
  const matchingInitialSnapshot = initialAssistantSnapshotRef.current?.sessionId === resumeSessionId
    ? initialAssistantSnapshotRef.current
    : undefined;

  useEffect(() => {
    fetchResearchTopic(topicId)
      .then(setTopic)
      .catch((reason) => {
        if (reason instanceof Error && /^404(?:\s|:|$)/.test(reason.message)) {
          onTopicUnavailable?.();
          return;
        }
        setError(reason instanceof Error ? reason.message : '专题加载失败');
      })
      .finally(() => setLoading(false));
  }, [topicId]);

  useEffect(() => {
    if (restoredChatState.restored) return;

    let cancelled = false;
    listChatSessions(topicId)
      .then((result) => {
        if (cancelled) return;
        const sessionId = result.items[0]?.id;
        activeSessionIdRef.current = sessionId;
        setResumeSessionId(sessionId);
        setResearchTopicChatState(topicId, sessionId);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setResumeStateReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [restoredChatState.restored, topicId]);

  const loadHistory = async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const result = await listAllChatSessions();
      setHistory(sortHistory(result.items.filter((session) => session.messageCount > 0)));
    } catch (reason) {
      setHistoryError(reason instanceof Error ? reason.message : '历史会话加载失败');
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (historyOpen) void loadHistory();
  }, [historyOpen, topicId]);

  const closeHistory = () => {
    setHistoryOpen(false);
    setActiveMenuSessionId(null);
    setRenamingSessionId(null);
  };

  const filteredHistory = useMemo(
    () => filterAssistantHistory(history, historyFilter),
    [history, historyFilter],
  );

  const handleLoadSession = async (session: ChatSessionSummary) => {
    if (activeMenuSessionId) {
      setActiveMenuSessionId(null);
      return;
    }
    if (loadingSessionId) return;
    setLoadingSessionId(session.id);
    setHistoryError(null);
    const currentSessionId = activeSessionIdRef.current;
    const currentSessionAlreadyEnded = Boolean(
      currentSessionId && history.find((session) => session.id === currentSessionId)?.endedAt,
    );
    try {
      if (currentSessionId && currentSessionId !== session.id && !currentSessionAlreadyEnded) {
        await endChatSession(currentSessionId);
      }
      if (!session.topicId) {
        persistGeneralResumeSessionId(session.id);
        closeHistory();
        if (onSelectGeneralSession) onSelectGeneralSession(session.id);
        else onExitTopicMode?.();
        return;
      }
      if (session.topicId !== topicId) {
        setResearchTopicChatState(session.topicId, session.id);
        const nextTopic = await fetchResearchTopic(session.topicId);
        closeHistory();
        if (onSelectTopic) onSelectTopic(nextTopic);
        else onBackToTopics();
        return;
      }
      activeSessionIdRef.current = session.id;
      setResumeSessionId(session.id);
      setResearchTopicChatState(topicId, session.id);
      closeHistory();
    } catch (reason) {
      setHistoryError(reason instanceof Error ? reason.message : '切换会话失败，当前会话已保留');
    } finally {
      setLoadingSessionId(null);
    }
  };

  const handleTogglePinned = async (session: ChatSessionSummary) => {
    setUpdatingSessionId(session.id);
    try {
      const updated = await updateChatSession(session.id, { pinned: !session.pinned });
      setHistory((items) => sortHistory(items.map((item) => (
        item.id === session.id ? { ...item, ...updated } : item
      ))));
      setActiveMenuSessionId(null);
    } catch (reason) {
      setHistoryError(reason instanceof Error ? reason.message : '更新专题会话失败');
    } finally {
      setUpdatingSessionId(null);
    }
  };

  const handleRenameSession = async () => {
    if (!renamingSessionId) return;
    const title = renameValue.trim();
    if (!title) return;
    setUpdatingSessionId(renamingSessionId);
    try {
      const updated = await updateChatSession(renamingSessionId, { title });
      setHistory((items) => sortHistory(items.map((item) => (
        item.id === renamingSessionId ? { ...item, ...updated } : item
      ))));
      setRenamingSessionId(null);
      setRenameValue('');
    } catch (reason) {
      setHistoryError(reason instanceof Error ? reason.message : '重命名专题会话失败');
    } finally {
      setUpdatingSessionId(null);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    setDeletingSessionId(sessionId);
    try {
      await deleteChatSession(sessionId);
      setHistory((items) => items.filter((session) => session.id !== sessionId));
      setActiveMenuSessionId(null);
      clearDeletedAssistantSessionState(sessionId);
      clearDeletedResearchTopicSessionState(sessionId);
      if (activeSessionIdRef.current === sessionId) {
        activeSessionIdRef.current = undefined;
        setResumeSessionId(undefined);
        setResearchTopicChatState(topicId, undefined);
      }
    } catch (reason) {
      setHistoryError(reason instanceof Error ? reason.message : '删除专题会话失败');
    } finally {
      setDeletingSessionId(null);
    }
  };

  const handleNewSession = async () => {
    if (newSessionRequestPendingRef.current) return;
    newSessionRequestPendingRef.current = true;
    setNewSessionPending(true);
    setNewSessionError(null);
    stopActiveAssistantStream();

    try {
      const session = await createChatSession('投资专题对话', topicId);
      openNewSessionRef.current();
      activeSessionIdRef.current = session.id;
      setResumeSessionId(session.id);
      setResearchTopicChatState(topicId, session.id);
      closeHistory();
    } catch (reason) {
      setNewSessionError(reason instanceof Error ? reason.message : '新建专题会话失败，当前会话已保留');
    } finally {
      newSessionRequestPendingRef.current = false;
      setNewSessionPending(false);
    }
  };

  useEffect(() => {
    if (keyboardBackdropTimerRef.current !== null) {
      window.clearTimeout(keyboardBackdropTimerRef.current);
      keyboardBackdropTimerRef.current = null;
    }
    if (keyboardVisible) {
      setKeyboardBackdropVisible(true);
      return;
    }
    if (keyboardBackdropVisible) {
      keyboardBackdropTimerRef.current = window.setTimeout(() => {
        setKeyboardBackdropVisible(false);
        keyboardBackdropTimerRef.current = null;
      }, 800);
    }
  }, [keyboardBackdropVisible, keyboardVisible]);

  useEffect(() => () => {
    if (keyboardBackdropTimerRef.current !== null) {
      window.clearTimeout(keyboardBackdropTimerRef.current);
    }
  }, []);

  return (
    <>
      <div
      className={`investment-assistant-overlay research-topic-sheet-overlay${embedded ? ' is-embedded' : ''}${keyboardBackdropVisible ? ' has-keyboard-backdrop' : ''}`}
      hidden={!active}
      aria-hidden={!active}
      style={{ display: active ? undefined : 'none' }}
      onClick={embedded ? (event) => event.stopPropagation() : handleClose}
      >
      <section
        className={`investment-assistant-sheet research-topic-half-sheet${embedded ? ' is-embedded' : ''}${fullscreen ? ' is-fullscreen' : ''}${keyboardVisible ? ' is-keyboard-open' : ''}${continuingFlow ? ' is-flow-transition' : ''}`}
        style={embedded ? undefined : {
          bottom: 0,
          height: fullscreen || keyboardVisible ? 'var(--app-viewport-height)' : sheetHeight,
        }}
        onClick={(event) => event.stopPropagation()}
        aria-label={topic ? `${topic.name}专题问答` : '专题研究问答'}
      >
          {(loading || !resumeStateReady) && <div className="research-topic-sheet-state"><Loader2 className="spin" />正在进入专题…</div>}
          {!loading && resumeStateReady && (error || !topic) && <div className="research-topic-sheet-state error">{error ?? '专题不存在'}</div>}
          {!loading && resumeStateReady && topic && (
            <InvestmentAssistantPanel
              key={`${topic.id}:${resumeSessionId ?? 'new'}`}
              active={active}
              topicId={topic.id}
              topicName={topic.name}
              topicTags={topic.tags}
              scopeStorageKey={`researchTopicScope:${topic.id}`}
              inputPlaceholder="写下你的研究目标"
              savedNoteReturnSurface="sheet"
              resumeSessionId={resumeSessionId}
              initialSnapshot={matchingInitialSnapshot}
              onSnapshotChange={(snapshot) => {
                if (activeSessionIdRef.current && !snapshot.sessionId) return;
                activeSessionIdRef.current = snapshot.sessionId;
                setResearchTopicChatState(topic.id, snapshot.sessionId);
                setResearchTopicAssistantSnapshot(topic.id, snapshot);
              }}
              onOpenTopic={(_topicId, _snapshot, nextTopic) => {
                if (!nextTopic || nextTopic.id === topic.id) return;
                stopActiveAssistantStream();
                if (onSelectTopic) onSelectTopic(nextTopic);
                else onBackToTopics();
              }}
              onClearTopic={onExitTopicMode}
              onInputFocusChange={(focused, focusViewportHeight) => {
                if (focused && focusViewportHeight !== undefined) {
                  inputFocusViewportHeightRef.current = focusViewportHeight;
                }
                setInputFocused(focused);
              }}
              welcomeContent={(onSelect) => (
                <>
                  <p className="investment-assistant-greeting">Hi，我是您的专题研究助手。</p>
                  <div className="investment-assistant-suggestions">
                    {TOPIC_SUGGESTIONS.map((suggestion) => (
                      <button
                        className="investment-assistant-suggestion"
                        key={suggestion}
                        type="button"
                        onClick={() => onSelect(suggestion)}
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </>
              )}
              header={({ openNewSession }) => {
                openNewSessionRef.current = openNewSession;
                return (
                <header className="investment-assistant-header research-topic-sheet-header">
                  <div className="investment-assistant-profile">
                    {fullscreen && (
                      <button
                        className="assistant-history-menu-button"
                        onClick={() => setHistoryOpen(true)}
                        type="button"
                        aria-label="打开历史会话"
                        title="打开当前专题历史会话"
                      >
                        <Menu size={24} strokeWidth={2.8} />
                      </button>
                    )}
                    <img className="investment-assistant-avatar" src={investmentAssistantAvatar} alt="投资助手头像" />
                    <div className="investment-assistant-titles">
                      <span className="investment-assistant-name research-topic-sheet-name">{topic.name}</span>
                      <span className="investment-assistant-subtitle">专题研究 · 多角色研报</span>
                    </div>
                  </div>
                  <div className="investment-assistant-actions">
                    {fullscreen ? (
                      <>
                        <button
                          className="investment-assistant-icon-button"
                          type="button"
                          onClick={() => void handleNewSession()}
                          disabled={newSessionPending}
                          aria-label="新建当前专题会话"
                          title="新建当前专题会话"
                        >
                          {newSessionPending
                            ? <Loader2 className="spin" size={20} strokeWidth={2.4} />
                            : <MessageSquarePlus size={20} strokeWidth={2.4} />}
                        </button>
                      </>
                    ) : allowFullscreen ? (
                      <button
                        className="investment-assistant-icon-button"
                        type="button"
                        onClick={onExpandFullscreen}
                        aria-label="扩展到全屏"
                      >
                        <Maximize2 size={20} strokeWidth={2.5} />
                      </button>
                    ) : null}
                    <button className="investment-assistant-icon-button" type="button" onClick={handleClose} aria-label="关闭" title="关闭">
                      <X size={22} strokeWidth={2.5} />
                    </button>
                  </div>
                </header>
                );
              }}
            />
          )}
          {newSessionError && (
            <div className="assistant-page-error" role="alert">
              <span>{newSessionError}</span>
              <button type="button" onClick={() => setNewSessionError(null)}>关闭</button>
            </div>
          )}
      </section>
      </div>

      {active && historyOpen && (
        <div
          className="assistant-history-overlay"
          onClick={(event) => {
            event.stopPropagation();
            closeHistory();
          }}
        >
          <aside
            className="assistant-history-drawer"
            onClick={(event) => {
              event.stopPropagation();
              setActiveMenuSessionId(null);
            }}
          >
            <header className="assistant-history-header">
              <div className="assistant-history-title">
                <img className="assistant-history-avatar" src={investmentAssistantAvatar} alt="" aria-hidden="true" />
                <span>历史会话</span>
              </div>
              <AssistantHistoryFilter
                sessions={history}
                value={historyFilter}
                onChange={setHistoryFilter}
              />
            </header>

            <div className="assistant-history-body">
              {historyLoading && (
                <div className="assistant-history-state">
                  <Loader2 className="spin" size={18} />
                  <span>正在加载历史会话...</span>
                </div>
              )}
              {!historyLoading && historyError && (
                <div className="assistant-history-state error">
                  <span>{historyError}</span>
                  <button onClick={() => void loadHistory()} type="button">重试</button>
                </div>
              )}
              {!historyLoading && !historyError && filteredHistory.length === 0 && (
                <div className="assistant-history-state">当前筛选下暂无历史会话</div>
              )}
              {!historyLoading && !historyError && filteredHistory.length > 0 && (
                <div className="assistant-history-list">
                  {filteredHistory.map((session, index) => {
                    const group = formatHistoryTime(session.createdAt);
                    const previous = index > 0 ? formatHistoryTime(filteredHistory[index - 1].createdAt) : null;
                    const description = buildChatHistoryPreview(session.lastMessage) || '暂无会话内容';
                    return (
                      <Fragment key={session.id}>
                        {group !== previous && <div className="assistant-history-group">{group}</div>}
                        <div className={`assistant-history-item-wrap${activeMenuSessionId === session.id ? ' menu-open' : ''}`}>
                          <button
                            className={`assistant-history-item${resumeSessionId === session.id ? ' active' : ''}`}
                            onClick={() => void handleLoadSession(session)}
                            disabled={loadingSessionId !== null}
                            type="button"
                          >
                            <span className="assistant-history-item-main">
                              <strong title={session.title || (session.topicId ? '新的专题会话' : '新的会话')}>
                                {session.title || (session.topicId ? '新的专题会话' : '新的会话')}
                              </strong>
                              {session.topicName && (
                                <span className="assistant-history-topic-tag" title={session.topicName}>
                                  {session.topicName}
                                </span>
                              )}
                              <span className="assistant-history-item-description" title={description}>
                                {loadingSessionId === session.id ? '正在切换...' : description}
                              </span>
                            </span>
                          </button>
                          <button
                            className="assistant-history-more"
                            onClick={(event) => {
                              event.stopPropagation();
                              setActiveMenuSessionId((current) => current === session.id ? null : session.id);
                            }}
                            type="button"
                            aria-label="会话更多操作"
                          >
                            <MoreVertical size={18} strokeWidth={2.3} />
                          </button>
                          {activeMenuSessionId === session.id && (
                            <div className="assistant-history-action-menu" onClick={(event) => event.stopPropagation()}>
                              <button
                                className="assistant-history-action"
                                onClick={() => void handleTogglePinned(session)}
                                disabled={updatingSessionId === session.id}
                                type="button"
                              >
                                <span>{session.pinned ? '取消置顶' : '置顶'}</span>
                                {session.pinned ? <PinOff size={18} strokeWidth={2.2} /> : <Pin size={18} strokeWidth={2.2} />}
                              </button>
                              <button
                                className="assistant-history-action"
                                onClick={() => {
                                  setRenamingSessionId(session.id);
                                  setRenameValue(session.title || '新的专题会话');
                                  setActiveMenuSessionId(null);
                                }}
                                disabled={updatingSessionId === session.id}
                                type="button"
                              >
                                <span>重命名</span>
                                <Edit3 size={18} strokeWidth={2.2} />
                              </button>
                              <button
                                className="assistant-history-action danger"
                                onClick={() => void handleDeleteSession(session.id)}
                                disabled={deletingSessionId === session.id}
                                type="button"
                              >
                                <span>{deletingSessionId === session.id ? '删除中...' : '删除'}</span>
                                <Trash2 size={18} strokeWidth={2.2} />
                              </button>
                            </div>
                          )}
                        </div>
                      </Fragment>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              className="assistant-history-new-button"
              onClick={() => void handleNewSession()}
              disabled={newSessionPending}
              type="button"
            >
              {newSessionPending
                ? <Loader2 className="spin" size={20} strokeWidth={2.4} />
                : <MessageSquarePlus size={20} strokeWidth={2.4} />}
              <span>{newSessionPending ? '正在新建...' : '新建专题会话'}</span>
            </button>
          </aside>
        </div>
      )}

      {active && renamingSessionId && (
        <div
          className="assistant-rename-overlay"
          onClick={(event) => {
            event.stopPropagation();
            setRenamingSessionId(null);
          }}
          {...renameKeyboardViewportSession.handlers}
        >
          <div className="assistant-rename-dialog" onClick={(event) => event.stopPropagation()}>
            <h3>重命名专题会话</h3>
            <input
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void handleRenameSession();
                if (event.key === 'Escape') setRenamingSessionId(null);
              }}
              maxLength={40}
              autoFocus
            />
            <div className="assistant-rename-actions">
              <button onClick={() => setRenamingSessionId(null)} type="button">取消</button>
              <button
                className="primary"
                onClick={() => void handleRenameSession()}
                disabled={!renameValue.trim() || updatingSessionId === renamingSessionId}
                type="button"
              >
                确定
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
