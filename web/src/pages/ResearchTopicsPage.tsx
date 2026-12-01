import { useEffect, useState } from 'react';
import { Loader2, Maximize2, MoreHorizontal, Pencil, Plus, Trash2, X } from 'lucide-react';
import { deleteResearchTopic, listResearchTopics, type ResearchTopic } from '../api/research-topics';
import investmentAssistantAvatar from '../assets/investment-assistant-avatar.png';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { clampSheetHeight, useMobileViewportHeight } from '../utils/mobile-viewport';
import { usePageScrollLock } from '../utils/page-scroll-lock';

interface ResearchTopicsPageProps {
  fullscreen: boolean;
  allowFullscreen?: boolean;
  continuingFlow?: boolean;
  onExpandFullscreen: () => void;
  onClose: () => void;
  onCreate: () => void;
  onEdit: (topic: ResearchTopic) => void;
  onSelectTopic: (topicId: string) => void;
}

export function ResearchTopicsPage({
  fullscreen,
  allowFullscreen = true,
  continuingFlow = false,
  onExpandFullscreen,
  onClose,
  onCreate,
  onEdit,
  onSelectTopic,
}: ResearchTopicsPageProps) {
  const [topics, setTopics] = useState<ResearchTopic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ResearchTopic | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [activeActionTopicId, setActiveActionTopicId] = useState<string | null>(null);
  const viewportHeight = useMobileViewportHeight(true);
  const sheetHeight = clampSheetHeight(viewportHeight, {
    ratio: 0.88,
    preferredMin: 420,
    hardMin: 320,
    topGap: 12,
  });
  usePageScrollLock(true);

  useEffect(() => {
    listResearchTopics()
      .then((result) => setTopics(result.items))
      .catch((reason) => setError(reason instanceof Error ? reason.message : '专题加载失败'))
      .finally(() => setLoading(false));
  }, []);

  const executeDelete = async () => {
    if (!deleteTarget) return;
    const topic = deleteTarget;
    setDeleteTarget(null);
    setDeletingId(topic.id);
    setError(null);
    try {
      await deleteResearchTopic(topic.id);
      setTopics((current) => current.filter((item) => item.id !== topic.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '专题删除失败');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <>
      <div className="investment-assistant-overlay research-topics-sheet-overlay" onClick={onClose}>
        <section
          className={`investment-assistant-sheet research-topic-half-sheet research-topics-sheet${fullscreen ? ' is-fullscreen' : ''}${continuingFlow ? ' is-flow-transition' : ''}`}
          style={{ bottom: 0, height: fullscreen ? 'var(--app-viewport-height)' : sheetHeight }}
          onClick={(event) => {
            event.stopPropagation();
            setActiveActionTopicId(null);
          }}
          aria-label="投资专题"
        >
          <header className="investment-assistant-header research-topic-sheet-header">
            <div className="investment-assistant-profile">
              <img className="investment-assistant-avatar" src={investmentAssistantAvatar} alt="投资助手头像" />
              <div className="investment-assistant-titles">
                <span className="investment-assistant-name research-topic-sheet-name">投资专题</span>
                <span className="investment-assistant-subtitle">选择专题或新建专题</span>
              </div>
            </div>
            <div className="investment-assistant-actions">
              {!fullscreen && allowFullscreen && (
                <button
                  className="investment-assistant-icon-button"
                  type="button"
                  onClick={onExpandFullscreen}
                  aria-label="扩展到全屏"
                  title="扩展到全屏"
                >
                  <Maximize2 size={20} strokeWidth={2.5} />
                </button>
              )}
              <button className="investment-assistant-icon-button" type="button" onClick={onClose} aria-label="关闭" title="关闭">
                <X size={22} strokeWidth={2.5} />
              </button>
            </div>
          </header>

          <div className="research-topics-sheet-body">
            <section className="research-topics-content">
              <h1>投资专题</h1>
              <p>选择已有专题继续问答，或创建一个新的研究方向。</p>
              <div className="research-topics-subhead">
                <span>我的专题</span>
                <button type="button" onClick={onCreate}><Plus size={18} />新建专题</button>
              </div>

              {loading && <div className="research-page-state"><Loader2 className="spin" />正在加载专题…</div>}
              {error && <div className="research-page-state error">{error}</div>}
              {!loading && !error && topics.length === 0 && (
                <div className="research-page-state">还没有专题研究，先创建一个研究方向吧。</div>
              )}
              <div className="research-topic-list">
                {topics.map((topic) => (
                  <article
                    key={topic.id}
                    className={`research-topic-card${activeActionTopicId === topic.id ? ' menu-open' : ''}`}
                  >
                    <button
                      className="research-topic-card-open"
                      type="button"
                      onClick={() => onSelectTopic(topic.id)}
                      aria-label={`进入专题：${topic.name}`}
                    />
                    <div className="research-topic-card-content">
                      <span className="research-topic-card-main">
                        <strong>{topic.name}</strong>
                        <span className="research-topic-tags">
                          {topic.tags.length > 0 ? topic.tags.map((tag) => <small key={tag}>{tag}</small>) : <small>暂无有效标签</small>}
                        </span>
                      </span>
                    </div>
                    <div className="research-topic-card-actions">
                      <button
                        className="research-topic-more-button"
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setActiveActionTopicId((current) => current === topic.id ? null : topic.id);
                        }}
                        aria-label={`专题操作：${topic.name}`}
                        aria-expanded={activeActionTopicId === topic.id}
                        title="专题操作"
                      >
                        <MoreHorizontal size={20} strokeWidth={2.2} />
                      </button>
                      {activeActionTopicId === topic.id && (
                        <div
                          className="research-topic-action-menu"
                          role="menu"
                          aria-label={`${topic.name}的操作`}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setActiveActionTopicId(null);
                              onEdit(topic);
                            }}
                            aria-label={`编辑专题：${topic.name}`}
                          >
                            <Pencil size={17} strokeWidth={2.1} />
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
                            disabled={deletingId === topic.id}
                          >
                            {deletingId === topic.id
                              ? <Loader2 className="spin" size={17} />
                              : <Trash2 size={17} strokeWidth={2.1} />}
                            <span>{deletingId === topic.id ? '删除中…' : '删除专题'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          </div>
        </section>
      </div>
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onConfirm={() => void executeDelete()}
        onCancel={() => setDeleteTarget(null)}
      >
        确定要删除专题 <span className="confirm-note-title">{deleteTarget?.name}</span> 吗？
      </ConfirmDialog>
    </>
  );
}
