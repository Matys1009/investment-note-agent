import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ChevronRight,
  ChevronLeft,
  History,
  Loader2,
  MessageSquareText,
} from 'lucide-react';
import memoryPicture from '../assets/memorypic.png';
import {
  MemoryProfileEditorSheet,
  type MemoryProfileCategory,
  type MemoryProfileEditorItem,
} from '../components/MemoryProfileEditorSheet';
import { routes } from '../routes';
import {
  applyUserMemoryMutations,
  fetchMemoryOperations,
  fetchUserProfile,
  setUserProfileEnabled,
  type MemoryCategory,
  type MemoryOperation,
  type MemoryOrigin,
  type UserMemoryMutation,
  type UserProfile,
} from '../api/user-profile';
import { clearAssistantSnapshot, setResumeSessionId } from '../utils/chunk-jump';

interface ProfileMemory {
  id: string;
  label: string;
  source: string;
  content: string;
  category: MemoryCategory;
}

type ProfileEditorState = { category: MemoryCategory };

const CATEGORY_TO_LABEL: Record<MemoryCategory, MemoryProfileCategory> = {
  response_preference: '回答偏好',
  analysis_preference: '分析偏好',
  long_term_interest: '长期关注',
  current_goal: '当前目标',
  user_boundary: '用户边界',
};
const CATEGORY_DESCRIPTIONS: Record<MemoryCategory, string> = {
  response_preference: '回答的语言、结构与表达方式',
  analysis_preference: '研究框架、分析顺序与关注指标',
  long_term_interest: '持续跟踪的市场、行业与公司',
  current_goal: '正在跨会话推进的研究任务',
  user_boundary: '系统需要长期遵守的使用边界',
};
const ORIGIN_LABELS: Record<MemoryOrigin, string> = {
  realtime_extractor: '对话记忆',
  summarizer: '周期整理',
  user_manual: '手动添加',
};
const OPERATION_LABELS: Record<MemoryOperation['operation'], string> = {
  add: '新增',
  update: '更新',
  delete: '删除',
  clear: '清空',
  enable: '开启',
  disable: '关闭',
};
const MEMORY_OPERATIONS_PAGE_SIZE = 10;

function mapProfile(profile: UserProfile): ProfileMemory[] {
  return profile.items.map((item) => ({
    id: item.memoryId,
    label: CATEGORY_TO_LABEL[item.category],
    source: ORIGIN_LABELS[item.origin],
    content: item.content,
    category: item.category,
  }));
}

function groupProfile(profile: ProfileMemory[]) {
  return (Object.keys(CATEGORY_TO_LABEL) as MemoryCategory[])
    .map((category) => ({
      category,
      label: CATEGORY_TO_LABEL[category],
      items: profile.filter((item) => item.category === category),
    }));
}

export function MemoryPage() {
  const navigate = useNavigate();
  const [profile, setProfile] = useState<ProfileMemory[]>([]);
  const [profileEnabled, setProfileEnabled] = useState(true);
  const [profileVersion, setProfileVersion] = useState(0);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileEditor, setProfileEditor] = useState<ProfileEditorState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [operations, setOperations] = useState<MemoryOperation[]>([]);
  const [operationsTotal, setOperationsTotal] = useState(0);
  const [operationsLoading, setOperationsLoading] = useState(true);
  const [operationsLoadingMore, setOperationsLoadingMore] = useState(false);
  const [operationsError, setOperationsError] = useState<string | null>(null);

  const applyProfile = useCallback((nextProfile: UserProfile) => {
    setProfile(mapProfile(nextProfile));
    setProfileEnabled(nextProfile.enabled);
    setProfileVersion(nextProfile.version);
    setProfileError(null);
  }, []);

  const loadUserProfile = useCallback(() => {
    setProfileLoading(true);
    setProfileError(null);
    fetchUserProfile()
      .then(applyProfile)
      .catch(() => setProfileError('用户画像加载失败，请稍后重试'))
      .finally(() => setProfileLoading(false));
  }, [applyProfile]);

  const loadOperations = useCallback((offset = 0) => {
    if (offset === 0) {
      setOperationsLoading(true);
      setOperationsError(null);
    } else {
      setOperationsLoadingMore(true);
    }
    return fetchMemoryOperations(MEMORY_OPERATIONS_PAGE_SIZE, offset)
      .then((page) => {
        setOperations((current) => offset === 0 ? page.items : [...current, ...page.items]);
        setOperationsTotal(page.total);
        setOperationsError(null);
      })
      .catch(() => setOperationsError('记忆变更记录加载失败，请稍后重试'))
      .finally(() => {
        setOperationsLoading(false);
        setOperationsLoadingMore(false);
      });
  }, []);

  useEffect(() => {
    loadUserProfile();
    void loadOperations();
  }, [loadOperations, loadUserProfile]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const saveProfileItems = async (value: {
    category: MemoryProfileCategory;
    items: MemoryProfileEditorItem[];
  }) => {
    if (!profileEditor) return;
    const category = profileEditor.category;
    const operations: UserMemoryMutation[] = [];
    const existing = profile.filter((item) => item.category === category);
    const nextById = new Map(value.items
      .filter((item): item is MemoryProfileEditorItem & { memoryId: string } => Boolean(item.memoryId))
      .map((item) => [item.memoryId, item]));
    for (const item of existing) {
      const next = nextById.get(item.id);
      if (!next) {
        operations.push({ operation: 'delete', memoryId: item.id });
      } else if (next.content !== item.content) {
        operations.push({
          operation: 'update',
          memoryId: item.id,
          category,
          content: next.content,
        });
      }
    }
    for (const item of value.items) {
      if (!item.memoryId) operations.push({ operation: 'add', category, content: item.content });
    }
    if (operations.length === 0) {
      setProfileEditor(null);
      return;
    }
    setProfileSaving(true);
    try {
      const nextProfile = await applyUserMemoryMutations(operations, profileVersion);
      applyProfile(nextProfile);
      void loadOperations();
      setProfileEditor(null);
    } catch (error) {
      setNotice(error instanceof Error && error.message.startsWith('409:')
        ? '用户画像已更新，请刷新后重试'
        : '记忆保存失败，请稍后重试');
      if (error instanceof Error && error.message.startsWith('409:')) loadUserProfile();
    } finally {
      setProfileSaving(false);
    }
  };

  const toggleProfile = async () => {
    if (profileSaving || profileLoading) return;
    setProfileSaving(true);
    try {
      applyProfile(await setUserProfileEnabled(!profileEnabled, profileVersion));
      void loadOperations();
    } catch (error) {
      setNotice(error instanceof Error && error.message.startsWith('409:')
        ? '用户画像已更新，请刷新后重试'
        : '用户画像设置失败，请稍后重试');
      if (error instanceof Error && error.message.startsWith('409:')) loadUserProfile();
    } finally {
      setProfileSaving(false);
    }
  };

  const openOperationSession = (operation: MemoryOperation) => {
    if (!operation.sessionId) return;
    clearAssistantSnapshot();
    setResumeSessionId(operation.sessionId);
    navigate(routes.assistant, {
      state: {
        memoryOperationId: operation.operationId,
        memoryQueryId: operation.queryId,
      },
    });
  };

  return (
    <main className="memory-page">
      <header className="memory-page-header">
        <Link className="memory-back-button" to={routes.notes} aria-label="返回笔记列表">
          <ChevronLeft size={25} strokeWidth={2.5} />
        </Link>
        <h1>记忆库</h1>
        <span />
      </header>

      <section className="memory-profile-card" aria-labelledby="memory-profile-title">
        <div className="memory-profile-heading">
          <div className="memory-profile-title-block">
            <span className="memory-profile-title-icon">
              <img src={memoryPicture} alt="" aria-hidden="true" />
            </span>
            <div>
              <div className="memory-profile-title-row">
                <h2 id="memory-profile-title">用户画像</h2>
                <span>({profile.length}条)</span>
              </div>
              <p>帮助投资助手在后续对话中更懂你</p>
            </div>
          </div>
          <div className="memory-profile-controls">
            <span className={`memory-profile-status${profileEnabled ? ' is-on' : ''}`}>
              {profileEnabled ? '已开启' : '已关闭'}
            </span>
            <button
              type="button"
              className={`memory-toggle${profileEnabled ? ' is-on' : ''}`}
              role="switch"
              aria-checked={profileEnabled}
              aria-label="启用用户画像"
              disabled={profileLoading || profileSaving}
              onClick={() => void toggleProfile()}
            >
              <span />
            </button>
          </div>
        </div>

        {profileLoading && <p className="memory-timeline-state">用户画像加载中...</p>}
        {!profileLoading && profileError && (
          <div className="memory-timeline-state error">
            <span>{profileError}</span>
            <button type="button" onClick={loadUserProfile}>重试</button>
          </div>
        )}
        {!profileLoading && !profileError && (
          <div className={`memory-profile-list${profileEnabled ? '' : ' is-disabled'}`}>
            {groupProfile(profile).map((group) => (
              <article
                className={`memory-profile-item category-${group.category}`}
                key={group.category}
              >
                <header className="memory-profile-meta">
                  <div className="memory-profile-category-copy">
                    <div>
                      <strong>{group.label}</strong>
                      <span>{group.items.length}条</span>
                    </div>
                    <p>{CATEGORY_DESCRIPTIONS[group.category]}</p>
                  </div>
                  <div className="memory-profile-category-actions">
                    <button
                      type="button"
                      className="edit"
                      onClick={() => setProfileEditor({ category: group.category })}
                    >
                      编辑
                    </button>
                  </div>
                </header>
                <div className="memory-profile-item-list">
                  {group.items.length === 0 && (
                    <p className="memory-profile-item-empty">暂无记忆</p>
                  )}
                  {group.items.map((item) => (
                    <div className="memory-profile-item-content" key={item.id}>
                      <i aria-hidden="true" />
                      <div>
                        <p>{item.content}</p>
                        <span><i aria-hidden="true" />{item.source}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="memory-operations-card" aria-labelledby="memory-operations-title">
        <div className="memory-section-heading">
          <div>
            <History size={21} strokeWidth={2.3} aria-hidden="true" />
            <h2 id="memory-operations-title">记忆变更记录</h2>
            <span>({operationsTotal}条)</span>
          </div>
        </div>

        {operationsLoading && (
          <p className="memory-timeline-state">
            <Loader2 className="spin" size={17} />
            变更记录加载中...
          </p>
        )}
        {!operationsLoading && operationsError && operations.length === 0 && (
          <div className="memory-timeline-state error">
            <span>{operationsError}</span>
            <button type="button" onClick={() => void loadOperations()}>重试</button>
          </div>
        )}
        {!operationsLoading && !operationsError && operations.length === 0 && (
          <p className="memory-timeline-state">还没有记忆变更记录</p>
        )}
        <div className="memory-operation-list">
          {operations.map((operation) => (
            <article className="memory-operation-item" key={operation.operationId}>
              <div className="memory-operation-header">
                <div>
                  <span className={`memory-operation-badge ${operation.operation}`}>
                    {OPERATION_LABELS[operation.operation]}
                  </span>
                  <strong>{operation.category ? CATEGORY_TO_LABEL[operation.category] : '用户画像'}</strong>
                  <span>{ORIGIN_LABELS[operation.origin]}</span>
                </div>
                <time dateTime={operation.createdAt}>{formatOperationTime(operation.createdAt)}</time>
              </div>
              <MemoryOperationContent operation={operation} />
              {operation.triggerQuery && (
                <div className="memory-operation-query">
                  <MessageSquareText size={15} strokeWidth={2.2} aria-hidden="true" />
                  <span>触发：{operation.triggerQuery}</span>
                </div>
              )}
              {operation.sessionId && operation.sessionTitle && (
                <button
                  className="memory-operation-session"
                  type="button"
                  onClick={() => openOperationSession(operation)}
                >
                  <span>查看原对话</span>
                  <ChevronRight size={16} strokeWidth={2.3} />
                </button>
              )}
            </article>
          ))}
        </div>
        {operations.length < operationsTotal && (
          <button
            className="memory-operation-load-more"
            type="button"
            disabled={operationsLoadingMore}
            onClick={() => void loadOperations(operations.length)}
          >
            {operationsLoadingMore ? '加载中...' : '查看更多记录'}
          </button>
        )}
        {operationsError && operations.length > 0 && (
          <p className="memory-operation-inline-error">{operationsError}</p>
        )}
      </section>

      {notice && <div className="memory-notice" role="status">{notice}</div>}
      {profileEditor && (
        <MemoryProfileEditorSheet
          mode="edit"
          initialCategory={CATEGORY_TO_LABEL[profileEditor.category]}
          initialItems={profile
            .filter((item) => item.category === profileEditor.category)
            .map((item) => ({ memoryId: item.id, content: item.content }))}
          onCancel={() => setProfileEditor(null)}
          onSave={(value) => void saveProfileItems(value)}
        />
      )}
    </main>
  );
}

function MemoryOperationContent({ operation }: { operation: MemoryOperation }) {
  if (operation.operation === 'enable' || operation.operation === 'disable') {
    return <p className="memory-operation-content">已{operation.operation === 'enable' ? '开启' : '关闭'}用户画像</p>;
  }
  if (operation.operation === 'update' && operation.previousContent) {
    return (
      <div className="memory-operation-change">
        <p><span>修改前</span>{operation.previousContent}</p>
        <p><span>修改后</span>{operation.content ?? '无'}</p>
      </div>
    );
  }
  return (
    <p className="memory-operation-content">
      {operation.operation === 'delete' ? operation.previousContent ?? operation.content : operation.content ?? '无'}
    </p>
  );
}

function formatOperationTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}
