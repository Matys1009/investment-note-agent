import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Check,
  Database,
  GitBranch,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  createDatasetVersion,
  deleteDatasetVersion,
  fetchCurrentDatasetVersion,
  fetchDatasetVersions,
  switchDatasetVersion,
  type CurrentDatasetVersion,
  type DatasetVersion,
} from '../api/dataset-versions';
import { usePageScrollLock } from '../utils/page-scroll-lock';

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function formatBytes(value: number | null): string {
  if (value === null) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}

function shortHash(value: string | null): string {
  return value ? value.slice(0, 12) : '—';
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    creating: '创建中',
    ready: '可用',
    failed: '失败',
  };
  return labels[status] ?? status;
}

export function DatasetVersionsPanel() {
  const [versions, setVersions] = useState<DatasetVersion[]>([]);
  const [current, setCurrent] = useState<CurrentDatasetVersion | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<DatasetVersion | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DatasetVersion | null>(null);
  const [deleteConfirmationId, setDeleteConfirmationId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  usePageScrollLock(Boolean(pendingSwitch || pendingDelete));

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [versionItems, currentVersion] = await Promise.all([
        fetchDatasetVersions(),
        fetchCurrentDatasetVersion(),
      ]);
      setVersions(versionItems);
      setCurrent(currentVersion);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '数据版本加载失败');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || creating || switchingId || deletingId) return;
    setCreating(true);
    setError(null);
    setSuccess(null);
    try {
      const created = await createDatasetVersion({
        name: name.trim(),
        description: description.trim() || undefined,
      });
      setName('');
      setDescription('');
      setSuccess(`版本「${created.name}」已创建。`);
      await load(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '版本创建失败');
    } finally {
      setCreating(false);
    }
  };

  const handleSwitch = async () => {
    if (!pendingSwitch || switchingId || deletingId) return;
    const target = pendingSwitch;
    setPendingSwitch(null);
    setSwitchingId(target.id);
    setError(null);
    setSuccess(null);
    try {
      await switchDatasetVersion(target.id);
      setSuccess(`已一键重置到版本「${target.name}」。`);
      await load(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '版本重置失败');
    } finally {
      setSwitchingId(null);
    }
  };

  const handleDelete = async () => {
    if (
      !pendingDelete
      || pendingDelete.isCurrent
      || deleteConfirmationId !== pendingDelete.id
      || deletingId
      || switchingId
    ) return;
    const target = pendingDelete;
    setPendingDelete(null);
    setDeleteConfirmationId('');
    setDeletingId(target.id);
    setError(null);
    setSuccess(null);
    try {
      await deleteDatasetVersion(target.id);
      setSuccess(`版本「${target.name}」已删除，当前应用数据未受影响。`);
      await load(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '版本删除失败');
    } finally {
      setDeletingId(null);
    }
  };

  if (loading) {
    return (
      <div className="config-state-box">
        <Loader2 className="spin" size={26} />
        <span>正在读取数据版本…</span>
      </div>
    );
  }

  if (!current && error) {
    return (
      <div className="config-state-box error">
        <span>{error}</span>
        <button type="button" onClick={() => void load()}>重试</button>
      </div>
    );
  }

  return (
    <div className="config-content version-content">
      <div className="version-page-actions">
        <div>
          <h2>数据版本</h2>
          <p>保存全部业务数据、运行配置、音频与技能，并可一键重置到历史状态。</p>
        </div>
        <button
          className="config-refresh-button"
          type="button"
          onClick={() => void load(true)}
          disabled={refreshing || creating || Boolean(switchingId) || Boolean(deletingId)}
        >
          <RefreshCw size={17} className={refreshing ? 'spin' : undefined} />
          刷新
        </button>
      </div>

      {error && <div className="config-message error">{error}</div>}
      {success && <div className="config-message success">{success}</div>}

      {current && (
        <section className="version-summary-grid" aria-label="当前数据状态">
          <article className="version-summary-card primary">
            <Database size={21} />
            <span>当前数据</span>
            <strong>{current.noteCount}</strong>
            <small>{current.activeNoteCount} 篇已启用</small>
          </article>
          <article className="version-summary-card">
            <GitBranch size={21} />
            <span>匹配版本</span>
            <strong>{current.matchedVersionIds.length}</strong>
            <small>{current.matchedVersionIds.length ? '当前数据已有快照' : '当前数据尚未保存'}</small>
          </article>
          <article className="version-summary-card hash-card">
            <Archive size={21} />
            <span>状态指纹</span>
            <strong title={current.stateHash}>{shortHash(current.stateHash)}</strong>
            <small>用于识别完整应用状态是否变化</small>
          </article>
        </section>
      )}

      <section className="config-section version-create-section">
        <div className="config-section-heading">
          <span className="config-section-index"><Plus size={14} /></span>
          <div><h2>创建版本</h2><p>保存当前全部数据、可编辑运行配置、音频和技能。</p></div>
        </div>
        <form className="config-card version-create-form" onSubmit={handleCreate}>
          <label className="config-field">
            <span className="config-field-label">版本名称</span>
            <input
              className="config-input"
              value={name}
              maxLength={100}
              placeholder="例如：季度策略调整前"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="config-field version-description-field">
            <span className="config-field-label">说明（可选）</span>
            <input
              className="config-input"
              value={description}
              maxLength={1000}
              placeholder="记录这次快照的用途或背景"
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <button className="version-primary-button" type="submit" disabled={!name.trim() || creating || Boolean(switchingId) || Boolean(deletingId)}>
            {creating ? <Loader2 className="spin" size={17} /> : <Archive size={17} />}
            {creating ? '创建中…' : '创建快照'}
          </button>
        </form>
      </section>

      <section className="config-section version-list-section">
        <div className="config-section-heading">
          <span className="config-section-index">{String(versions.length).padStart(2, '0')}</span>
          <div><h2>历史版本</h2><p>选择已保存的完整快照，一键重置应用状态。</p></div>
        </div>

        {versions.length === 0 ? (
          <div className="config-card version-empty">
            <GitBranch size={24} />
            <strong>还没有数据版本</strong>
            <span>创建第一个快照后，版本会显示在这里。</span>
          </div>
        ) : (
          <div className="version-list">
            {versions.map((version) => (
              <article className={`config-card version-card ${version.isCurrent ? 'current' : ''}`} key={version.id}>
                <div className="version-card-main">
                  <div className="version-title-row">
                    <h3>{version.name}</h3>
                    {version.isCurrent && <span className="version-badge current"><Check size={12} />当前版本</span>}
                    <span className={`version-badge ${version.versionType}`}>
                      {version.versionType === 'safety' ? <ShieldCheck size={12} /> : <GitBranch size={12} />}
                      {version.versionType === 'safety' ? '自动安全版本' : '手动版本'}
                    </span>
                    {version.status !== 'ready' && (
                      <span className={`version-badge status-${version.status}`}>{statusLabel(version.status)}</span>
                    )}
                  </div>
                  {version.description && <p className="version-description">{version.description}</p>}
                  {version.error && <p className="version-error">{version.error}</p>}
                  <dl className="version-meta">
                    <div className="version-id-meta"><dt>版本 ID</dt><dd title={version.id}>{version.id}</dd></div>
                    <div><dt>笔记</dt><dd>{version.noteCount} 篇</dd></div>
                    <div><dt>有效笔记</dt><dd>{version.activeNoteCount} 篇</dd></div>
                    <div><dt>大小</dt><dd>{formatBytes(version.fileSizeBytes)}</dd></div>
                    <div><dt>状态指纹</dt><dd title={version.stateHash ?? version.contentHash ?? undefined}>{shortHash(version.stateHash ?? version.contentHash)}</dd></div>
                    <div><dt>创建时间</dt><dd>{formatDate(version.createdAt)}</dd></div>
                  </dl>
                </div>
                <div className="version-card-actions">
                  <button
                    className="version-switch-button"
                    type="button"
                    disabled={version.isCurrent || version.status !== 'ready' || creating || Boolean(switchingId) || Boolean(deletingId)}
                    onClick={() => setPendingSwitch(version)}
                  >
                    {switchingId === version.id ? <Loader2 className="spin" size={16} /> : <RotateCcw size={16} />}
                    {switchingId === version.id ? '重置中…' : version.isCurrent ? '正在使用' : '一键重置到此版本'}
                  </button>
                  {!version.isCurrent && (
                    <button
                      className="version-delete-button"
                      type="button"
                      aria-label={`删除版本“${version.name}”`}
                      disabled={creating || Boolean(switchingId) || Boolean(deletingId)}
                      onClick={() => {
                        setDeleteConfirmationId('');
                        setPendingDelete(version);
                      }}
                    >
                      {deletingId === version.id ? <Loader2 className="spin" size={16} /> : <Trash2 size={16} />}
                      {deletingId === version.id ? '删除中…' : '删除'}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {pendingSwitch && (
        <div className="version-confirm-overlay" role="presentation" onClick={() => setPendingSwitch(null)}>
          <div className="version-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="version-confirm-title" onClick={(event) => event.stopPropagation()}>
            <button className="version-confirm-close" type="button" aria-label="关闭" onClick={() => setPendingSwitch(null)}>
              <X size={19} />
            </button>
            <span className="version-confirm-icon"><RotateCcw size={23} /></span>
            <h3 id="version-confirm-title">重置到此版本？</h3>
            <p>全部业务数据、运行配置、音频和技能将恢复为「{pendingSwitch.name}」；未保存为版本的当前状态将无法恢复。版本列表和切换记录会保留。</p>
            <div className="version-confirm-actions">
              <button type="button" onClick={() => setPendingSwitch(null)}>取消</button>
              <button className="confirm" type="button" onClick={() => void handleSwitch()}>确认一键重置</button>
            </div>
          </div>
        </div>
      )}

      {pendingDelete && (
        <div className="version-confirm-overlay" role="presentation" onClick={() => {
          setPendingDelete(null);
          setDeleteConfirmationId('');
        }}>
          <div className="version-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="version-delete-confirm-title" onClick={(event) => event.stopPropagation()}>
            <button className="version-confirm-close" type="button" aria-label="关闭" onClick={() => {
              setPendingDelete(null);
              setDeleteConfirmationId('');
            }}>
              <X size={19} />
            </button>
            <span className="version-confirm-icon danger"><Trash2 size={23} /></span>
            <h3 id="version-delete-confirm-title">删除数据版本？</h3>
            <p>版本「{pendingDelete.name}」的快照文件将被永久删除，之后无法再重置或用于历史版本评测。当前应用数据不会被删除。</p>
            <label className="version-delete-confirm-field">
              <span>请输入完整版本 ID 以确认</span>
              <input
                className="config-input"
                value={deleteConfirmationId}
                aria-label="请输入完整版本 ID 以确认删除"
                autoComplete="off"
                spellCheck={false}
                placeholder="输入版本 ID"
                onChange={(event) => setDeleteConfirmationId(event.target.value)}
              />
              {deleteConfirmationId && deleteConfirmationId !== pendingDelete.id && (
                <small>版本 ID 不匹配</small>
              )}
            </label>
            <div className="version-confirm-actions">
              <button type="button" onClick={() => {
                setPendingDelete(null);
                setDeleteConfirmationId('');
              }}>取消</button>
              <button
                className="confirm danger"
                type="button"
                disabled={deleteConfirmationId !== pendingDelete.id}
                onClick={() => void handleDelete()}
              >确认删除</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
