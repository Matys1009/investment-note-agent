import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Edit3, Loader2, Menu, MessageSquarePlus, MoreVertical, Pin, PinOff, Trash2, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ChatSessionSummary,
  createChatSession,
  deleteChatSession,
  endChatSession,
  listAllChatSessions,
  updateChatSession,
} from '../api/chat';
import {
  InvestmentAssistantPanel,
  InvestmentAssistantSnapshot,
  INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY,
} from '../components/InvestmentAssistantSheet';
import {
  clearAssistantSnapshot,
  clearDeletedAssistantSessionState,
  clearResumeSessionId,
  getAssistantSnapshot,
  getResumeSessionId,
  isSheetAssistantStreamingHandoff,
  setFullPageAssistantStreaming,
  setAssistantSnapshot,
  setResumeSessionId as persistResumeSessionId,
  setSheetAssistantStreamingHandoff,
  stopActiveAssistantStream,
  subscribeAssistantSnapshot,
} from '../utils/chunk-jump';
import investmentAssistantAvatar from '../assets/investment-assistant-avatar.png';
import { usePageScrollLock } from '../utils/page-scroll-lock';
import { useMobileKeyboardViewportSession } from '../utils/mobile-viewport';
import { differenceInBeijingCalendarDays } from '../utils/time';
import { buildChatHistoryPreview } from '../utils/chat-history-preview';
import { routes } from '../routes';
import { ResearchTopicSheetFlow } from '../components/ResearchTopicSheetFlow';
import {
  AssistantHistoryFilter,
  filterAssistantHistory,
  type AssistantHistoryFilterValue,
} from '../components/AssistantHistoryFilter';
import type { ResearchTopic } from '../api/research-topics';
import {
  clearDeletedResearchTopicSessionState,
  setLastInvestmentAssistantModeGeneral,
  setLastInvestmentAssistantModeTopic,
  setResearchTopicChatState,
  startFreshResearchTopicAssistant,
} from '../utils/research-topic-chat-state';

function formatHistoryTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';

  const days = differenceInBeijingCalendarDays(date);

  if (days === 0) return '今天';
  if (days === 1) return '昨天';
  if (days < 30) return '过去30天';
  return '更早';
}

interface AssistantPageProps {
  active?: boolean;
}

function readGeneralAssistantSnapshot(
  routeSnapshot?: InvestmentAssistantSnapshot,
): InvestmentAssistantSnapshot | undefined {
  const storedSnapshot = getAssistantSnapshot<InvestmentAssistantSnapshot>();
  const snapshot = storedSnapshot ?? routeSnapshot;
  const belongsToTopic = Boolean(
    snapshot?.topicId
    || snapshot?.messages.some((message) => message.topicAnalysisMode),
  );
  if (!belongsToTopic) return snapshot;

  clearAssistantSnapshot();
  if (snapshot?.sessionId && getResumeSessionId() === snapshot.sessionId) {
    clearResumeSessionId();
  }
  return undefined;
}

export function AssistantPage({ active = true }: AssistantPageProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const memoryQueryId = (
    location.state as { memoryQueryId?: string } | null
  )?.memoryQueryId;
  const enteredFromSheet = Boolean(
    (location.state as { investmentAssistantFromSheet?: boolean } | null)?.investmentAssistantFromSheet,
  );
  const initialFullscreenTopicAssistant = (
    location.state as {
      investmentAssistantTopicMode?: { topicId: string; topic?: ResearchTopic };
    } | null
  )?.investmentAssistantTopicMode;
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
  const initialSnapshot = useMemo(() => {
    const state = location.state as { investmentAssistantSnapshot?: InvestmentAssistantSnapshot } | null;
    // The session snapshot is refreshed immediately before opening a saved note,
    // while this history entry may still carry the older snapshot used to enter
    // the full-page assistant.
    return readGeneralAssistantSnapshot(state?.investmentAssistantSnapshot);
  }, []);
  const [resumeSessionId, setResumeSessionId] = useState<string | undefined>(initialSnapshot?.sessionId ?? getResumeSessionId());
  const [panelSnapshot, setPanelSnapshot] = useState<InvestmentAssistantSnapshot | undefined>(initialSnapshot);
  const [externalSnapshot, setExternalSnapshot] = useState<InvestmentAssistantSnapshot | undefined>(
    isSheetAssistantStreamingHandoff() ? initialSnapshot : undefined,
  );
  const [mirroringSheetStream, setMirroringSheetStream] = useState(isSheetAssistantStreamingHandoff);
  const latestPanelSnapshotRef = useRef<InvestmentAssistantSnapshot | undefined>(initialSnapshot);
  const sheetHandoffCompletionPendingRef = useRef(false);
  const sheetHandoffUnsubscribeRef = useRef<(() => void) | null>(null);
  const newSessionRequestPendingRef = useRef(false);
  const lastActivationKeyRef = useRef<string | null>(active ? location.key : null);
  const [panelKey, setPanelKey] = useState(0);
  const [fullscreenTopicAssistant, setFullscreenTopicAssistant] = useState<{
    topicId: string;
    topic?: ResearchTopic;
  } | null>(initialFullscreenTopicAssistant ?? null);
  const renameKeyboardViewportSession = useMobileKeyboardViewportSession(
    active && renamingSessionId !== null,
  );
  usePageScrollLock(active && (historyOpen || renamingSessionId !== null));

  useLayoutEffect(() => {
    if (!active || renamingSessionId === null) return;
    renameKeyboardViewportSession.beginSession();
  }, [active, renameKeyboardViewportSession.beginSession, renamingSessionId]);

  useLayoutEffect(() => {
    if (!active || lastActivationKeyRef.current === location.key) return;
    lastActivationKeyRef.current = location.key;

    const requestedTopicAssistant = (
      location.state as {
        investmentAssistantTopicMode?: { topicId: string; topic?: ResearchTopic };
      } | null
    )?.investmentAssistantTopicMode;
    if (requestedTopicAssistant) {
      setFullscreenTopicAssistant(requestedTopicAssistant);
    }

    const state = location.state as { investmentAssistantSnapshot?: InvestmentAssistantSnapshot } | null;
    const nextSnapshot = readGeneralAssistantSnapshot(state?.investmentAssistantSnapshot);
    const currentSnapshot = latestPanelSnapshotRef.current;
    const currentIsStreaming = Boolean(
      currentSnapshot?.sending || currentSnapshot?.messages.some((message) => message.streaming),
    );
    if (currentIsStreaming) return;
    if (currentSnapshot && nextSnapshot && JSON.stringify(currentSnapshot) === JSON.stringify(nextSnapshot)) return;

    latestPanelSnapshotRef.current = nextSnapshot;
    setPanelSnapshot(nextSnapshot);
    setResumeSessionId(nextSnapshot?.sessionId ?? getResumeSessionId());
    setPanelKey((value) => value + 1);
  }, [active, location.key, location.state]);

  useEffect(() => {
    if (active) return;
    setHistoryOpen(false);
    setActiveMenuSessionId(null);
    setRenamingSessionId(null);
  }, [active]);

  useEffect(() => {
    if (!active || !isSheetAssistantStreamingHandoff()) return;
    setMirroringSheetStream(true);
    const initialHandoffSnapshot = getAssistantSnapshot<InvestmentAssistantSnapshot>();
    setExternalSnapshot(initialHandoffSnapshot);
    // Only a completed snapshot published by the source sheet can finish the
    // handoff. The stored value may briefly contain the full-page panel's
    // pre-handoff empty snapshot while the route transition is settling.
    sheetHandoffCompletionPendingRef.current = false;
    const unsubscribe = subscribeAssistantSnapshot((nextSnapshot) => {
      const snapshot = nextSnapshot as InvestmentAssistantSnapshot;
      latestPanelSnapshotRef.current = snapshot;
      setExternalSnapshot(snapshot);
      if (!snapshot.sending && !snapshot.messages.some((message) => message.streaming)) {
        // Keep mirroring until the full-page panel reports this completed
        // snapshot back through onSnapshotChange. Dropping the mirror in this
        // same React batch would hide the final snapshot before the child can
        // apply its `sending: false` state.
        sheetHandoffCompletionPendingRef.current = true;
      }
    });
    sheetHandoffUnsubscribeRef.current = unsubscribe;
    return () => {
      unsubscribe();
      if (sheetHandoffUnsubscribeRef.current === unsubscribe) {
        sheetHandoffUnsubscribeRef.current = null;
      }
    };
  }, [active, location.key]);

  const loadHistory = async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const response = await listAllChatSessions();
      setHistory(sortHistory(response.items.filter((session) => session.messageCount > 0)));
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : '历史会话加载失败');
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (historyOpen) {
      void loadHistory();
    }
  }, [historyOpen]);

  const handleLoadSession = async (session: ChatSessionSummary) => {
    if (activeMenuSessionId) {
      setActiveMenuSessionId(null);
      return;
    }
    if (loadingSessionId || newSessionPending) return;
    setLoadingSessionId(session.id);
    setHistoryError(null);
    const currentSessionId = latestPanelSnapshotRef.current?.sessionId ?? resumeSessionId;
    const currentSessionAlreadyEnded = Boolean(
      currentSessionId
      && history.find((session) => session.id === currentSessionId)?.endedAt,
    );
    try {
      if (currentSessionId && currentSessionId !== session.id && !currentSessionAlreadyEnded) {
        await endChatSession(currentSessionId);
      }
      if (session.topicId) {
        setResearchTopicChatState(session.topicId, session.id);
        setLastInvestmentAssistantModeTopic(session.topicId);
        setFullscreenTopicAssistant({ topicId: session.topicId });
        setHistoryOpen(false);
        return;
      }
      clearAssistantSnapshot();
      latestPanelSnapshotRef.current = undefined;
      setPanelSnapshot(undefined);
      setResumeSessionId(session.id);
      persistResumeSessionId(session.id);
      setPanelKey((value) => value + 1);
      setHistoryOpen(false);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : '切换会话失败，当前会话已保留');
    } finally {
      setLoadingSessionId(null);
    }
  };

  const sortHistory = (items: ChatSessionSummary[]) => (
    [...items].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    })
  );
  const filteredHistory = useMemo(
    () => filterAssistantHistory(history, historyFilter),
    [history, historyFilter],
  );

  const handleTogglePinned = async (session: ChatSessionSummary) => {
    setUpdatingSessionId(session.id);
    try {
      const updated = await updateChatSession(session.id, { pinned: !session.pinned });
      setHistory((items) => sortHistory(items.map((item) => (
        item.id === session.id ? { ...item, ...updated } : item
      ))));
      setActiveMenuSessionId(null);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : '更新会话失败');
    } finally {
      setUpdatingSessionId(null);
    }
  };

  const openRenameSession = (session: ChatSessionSummary) => {
    setRenamingSessionId(session.id);
    setRenameValue(session.title || '新的会话');
    setActiveMenuSessionId(null);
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
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : '重命名会话失败');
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
      const currentSessionId = latestPanelSnapshotRef.current?.sessionId ?? resumeSessionId;
      if (currentSessionId === sessionId) {
        clearAssistantSnapshot();
        clearResumeSessionId();
        latestPanelSnapshotRef.current = undefined;
        setPanelSnapshot(undefined);
        setResumeSessionId(undefined);
        setPanelKey((value) => value + 1);
      }
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : '删除会话失败');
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
      const session = await createChatSession('投资助手对话');
      sheetHandoffCompletionPendingRef.current = false;
      sheetHandoffUnsubscribeRef.current?.();
      sheetHandoffUnsubscribeRef.current = null;
      setSheetAssistantStreamingHandoff(false);
      setFullPageAssistantStreaming(false);
      setMirroringSheetStream(false);
      setExternalSnapshot(undefined);
      clearAssistantSnapshot();
      persistResumeSessionId(session.id);
      latestPanelSnapshotRef.current = undefined;
      setPanelSnapshot(undefined);
      setResumeSessionId(session.id);
      setPanelKey((value) => value + 1);
      setHistoryOpen(false);
      setActiveMenuSessionId(null);
    } catch (error) {
      setNewSessionError(error instanceof Error ? error.message : '新建会话失败，当前会话已保留');
    } finally {
      newSessionRequestPendingRef.current = false;
      setNewSessionPending(false);
    }
  };

  const persistCurrentSnapshot = () => {
    const snapshot = latestPanelSnapshotRef.current;
    if (snapshot) {
      setAssistantSnapshot(snapshot);
      if (snapshot.sessionId) persistResumeSessionId(snapshot.sessionId);
    }
  };

  const handleClose = () => {
    persistCurrentSnapshot();
    setLastInvestmentAssistantModeGeneral();
    navigate(-1);
  };

  const handleTopicAssistantClose = () => {
    persistCurrentSnapshot();
    setFullscreenTopicAssistant(null);
    navigate(-1);
  };

  const openFullscreenTopicAssistant = async (topicId: string, topic?: ResearchTopic) => {
    startFreshResearchTopicAssistant(topicId);
    setHistoryOpen(false);
    setFullscreenTopicAssistant({ topicId, topic });
  };

  const openGeneralHistorySession = (sessionId: string) => {
    clearAssistantSnapshot();
    latestPanelSnapshotRef.current = undefined;
    setPanelSnapshot(undefined);
    persistResumeSessionId(sessionId);
    setResumeSessionId(sessionId);
    setPanelKey((value) => value + 1);
    setLastInvestmentAssistantModeGeneral();
    setFullscreenTopicAssistant(null);
  };

  return (
    <main
      className={`assistant-page${enteredFromSheet ? ' entered-from-sheet' : ''}`}
      hidden={!active}
      aria-hidden={!active}
      style={{ display: active ? undefined : 'none' }}
    >
      <div className="assistant-page-shell">
        <InvestmentAssistantPanel
          key={panelKey}
          active={active && fullscreenTopicAssistant === null}
          resumeSessionId={resumeSessionId}
          focusMessageId={memoryQueryId}
          scopeStorageKey={INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY}
          initialSnapshot={panelSnapshot}
          externalSnapshot={mirroringSheetStream ? externalSnapshot : undefined}
          onSnapshotChange={(snapshot) => {
            latestPanelSnapshotRef.current = snapshot;
            if (mirroringSheetStream) {
              const streaming = snapshot.sending || snapshot.messages.some((message) => message.streaming);
              if (sheetHandoffCompletionPendingRef.current && !streaming) {
                sheetHandoffCompletionPendingRef.current = false;
                sheetHandoffUnsubscribeRef.current?.();
                sheetHandoffUnsubscribeRef.current = null;
                setMirroringSheetStream(false);
                setExternalSnapshot(undefined);
                setSheetAssistantStreamingHandoff(false);
                if (snapshot.sessionId) persistResumeSessionId(snapshot.sessionId);
                setFullPageAssistantStreaming(false);
              }
              return;
            }
            setAssistantSnapshot(snapshot);
            if (snapshot.sessionId) persistResumeSessionId(snapshot.sessionId);
            setFullPageAssistantStreaming(Boolean(
              snapshot.sending || snapshot.messages.some((message) => message.streaming),
            ));
          }}
          onOpenTopic={(topicId, snapshot, topic) => {
            latestPanelSnapshotRef.current = snapshot;
            setAssistantSnapshot(snapshot);
            if (snapshot.sessionId) persistResumeSessionId(snapshot.sessionId);
            void openFullscreenTopicAssistant(topicId, topic);
          }}
          onOpenTopicNotes={(topicId, snapshot) => {
            latestPanelSnapshotRef.current = snapshot;
            setAssistantSnapshot(snapshot);
            if (snapshot.sessionId) persistResumeSessionId(snapshot.sessionId);
            navigate(routes.topicNotes(topicId));
          }}
          savedNoteReturnSurface="page"
          header={() => (
            <header className="assistant-page-header investment-assistant-header">
              <div className="investment-assistant-profile">
                <button
                  className="assistant-history-menu-button"
                  onClick={() => setHistoryOpen(true)}
                  type="button"
                  aria-label="打开历史会话"
                >
                  <Menu size={24} strokeWidth={2.8} />
                </button>
                <img className="investment-assistant-avatar" src={investmentAssistantAvatar} alt="投资助手头像" />
                <div className="investment-assistant-titles">
                  <span className="investment-assistant-name">投资助手</span>
                  <span className="investment-assistant-subtitle">投资笔记 · 智能问答</span>
                </div>
              </div>
              <div className="investment-assistant-actions">
                <button
                  className="investment-assistant-icon-button"
                  onClick={() => void handleNewSession()}
                  disabled={newSessionPending}
                  type="button"
                  aria-label="新建会话"
                >
                  {newSessionPending
                    ? <Loader2 className="spin" size={22} strokeWidth={2.4} />
                    : <MessageSquarePlus size={22} strokeWidth={2.4} />}
                </button>
                <button
                  className="investment-assistant-icon-button"
                  onClick={handleClose}
                  type="button"
                  aria-label="返回"
                >
                  <X size={22} strokeWidth={2.5} />
                </button>
              </div>
            </header>
          )}
        />
      </div>

      {fullscreenTopicAssistant && (
        <ResearchTopicSheetFlow
          open={active}
          fullscreen
          allowFullscreen={false}
          initialView="assistant"
          initialTopicId={fullscreenTopicAssistant.topicId}
          initialTopic={fullscreenTopicAssistant.topic}
          onExpandFullscreen={() => undefined}
          onExitTopicMode={() => {
            setLastInvestmentAssistantModeGeneral();
            setFullscreenTopicAssistant(null);
          }}
          onSelectGeneralSession={openGeneralHistorySession}
          onClose={handleTopicAssistantClose}
        />
      )}

      {newSessionError && (
        <div className="assistant-page-error" role="alert">
          <span>{newSessionError}</span>
          <button type="button" onClick={() => setNewSessionError(null)}>关闭</button>
        </div>
      )}

      {historyOpen && (
        <div
          className="assistant-history-overlay"
          onClick={() => {
            setHistoryOpen(false);
            setActiveMenuSessionId(null);
            setRenamingSessionId(null);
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
                  <button onClick={loadHistory} type="button">重试</button>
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
                      <React.Fragment key={session.id}>
                        {group !== previous && <div className="assistant-history-group">{group}</div>}
                        <div className={`assistant-history-item-wrap${activeMenuSessionId === session.id ? ' menu-open' : ''}`}>
                          <button
                            className={`assistant-history-item${resumeSessionId === session.id ? ' active' : ''}`}
                            onClick={() => void handleLoadSession(session)}
                            disabled={loadingSessionId !== null || newSessionPending}
                            type="button"
                          >
                            <span className="assistant-history-item-main">
                              <strong title={session.title || '新的会话'}>{session.title || '新的会话'}</strong>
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
                              setActiveMenuSessionId((current) => (current === session.id ? null : session.id));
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
                                onClick={() => openRenameSession(session)}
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
                      </React.Fragment>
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
              <span>{newSessionPending ? '正在新建...' : '新建会话'}</span>
            </button>
          </aside>
        </div>
      )}

      {renamingSessionId && (
        <div
          className="assistant-rename-overlay"
          onClick={() => setRenamingSessionId(null)}
          {...renameKeyboardViewportSession.handlers}
        >
          <div className="assistant-rename-dialog" onClick={(event) => event.stopPropagation()}>
            <h3>重命名会话</h3>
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
    </main>
  );
}
