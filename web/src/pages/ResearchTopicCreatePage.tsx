import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, Loader2, Maximize2, X } from 'lucide-react';
import {
  createResearchTopic,
  listResearchTopicTags,
  updateResearchTopic,
  type ResearchTopic,
  type ResearchTopicTag,
} from '../api/research-topics';
import investmentAssistantAvatar from '../assets/investment-assistant-avatar.png';
import { clampSheetHeight, useMobileViewportHeight } from '../utils/mobile-viewport';
import { usePageScrollLock } from '../utils/page-scroll-lock';

interface ResearchTopicCreatePageProps {
  fullscreen: boolean;
  allowFullscreen?: boolean;
  continuingFlow?: boolean;
  presentation?: 'sheet' | 'dialog';
  topic?: ResearchTopic;
  onExpandFullscreen: () => void;
  onClose: () => void;
  onBack: () => void;
  onCreated?: (topicId: string) => void;
  onUpdated?: (topic: ResearchTopic) => void;
}

export function ResearchTopicCreatePage({
  fullscreen,
  allowFullscreen = true,
  continuingFlow = false,
  presentation = 'sheet',
  topic,
  onExpandFullscreen,
  onClose,
  onBack,
  onCreated,
  onUpdated,
}: ResearchTopicCreatePageProps) {
  const editing = Boolean(topic);
  const [name, setName] = useState(topic?.name ?? '');
  const [query, setQuery] = useState('');
  const [tags, setTags] = useState<ResearchTopicTag[]>([]);
  const [selected, setSelected] = useState<string[]>(topic?.tags ?? []);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const viewportHeight = useMobileViewportHeight(presentation === 'sheet');
  const sheetHeight = clampSheetHeight(viewportHeight, {
    ratio: 0.88,
    preferredMin: 420,
    hardMin: 320,
    topGap: 12,
  });
  usePageScrollLock(true);

  useEffect(() => {
    listResearchTopicTags()
      .then((result) => setTags(result.items))
      .catch((reason) => setError(reason instanceof Error ? reason.message : '标签加载失败'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    setName(topic?.name ?? '');
    setSelected(topic?.tags ?? []);
    setQuery('');
    setError(null);
  }, [topic]);

  const suggestions = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return [];
    return tags.filter((tag) => !selected.includes(tag.name) && tag.name.toLowerCase().includes(keyword)).slice(0, 8);
  }, [query, selected, tags]);
  const canSubmit = name.trim().length >= 1 && name.trim().length <= 30 && selected.length >= 1 && selected.length <= 5 && !saving;

  const addTag = (tag: string) => {
    if (selected.length >= 5 || selected.includes(tag)) return;
    setSelected((current) => [...current, tag]);
    setQuery('');
  };

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      if (topic) {
        const updated = await updateResearchTopic(topic.id, { name: name.trim(), tags: selected });
        onUpdated?.(updated);
      } else {
        const created = await createResearchTopic({ name: name.trim(), tags: selected });
        onCreated?.(created.id);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : editing ? '专题更新失败' : '专题创建失败');
    } finally {
      setSaving(false);
    }
  };

  const form = (
    <section className="research-topic-form">
      {presentation === 'sheet' ? (
        <>
          <h1>{editing ? '编辑投资专题' : '新建投资专题'}</h1>
          <p>专题将严格使用所选标签下的笔记，不会新建或复制笔记库。</p>
        </>
      ) : (
        <p className="research-topic-dialog-intro">专题将严格使用所选标签下的笔记，不会新建或复制笔记库。</p>
      )}

      <label className="research-form-label"><span>专题名称 <b>*</b></span><small>{name.length}/30</small></label>
      <input className="research-name-input" value={name} maxLength={30} onChange={(event) => setName(event.target.value)} placeholder="例如：AI 算力投资研究" />

      <label className="research-form-label"><span>专题标签 <b>*</b></span><small>{selected.length}/5</small></label>
      <small className="research-form-help">输入关键词搜索已有标签，最多选择5个。</small>
      <div className={`research-tag-input${query ? ' focused' : ''}`}>
        {selected.map((tag) => (
          <button type="button" key={tag} onClick={() => setSelected((current) => current.filter((item) => item !== tag))}>
            {tag}<X size={14} />
          </button>
        ))}
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索已有标签" />
      </div>

      {loading && <div className="research-tag-state"><Loader2 className="spin" />加载标签中…</div>}
      {!loading && query && suggestions.length === 0 && <div className="research-tag-state">没有匹配的已有标签</div>}
      {suggestions.length > 0 && (
        <div className="research-tag-suggestions">
          {suggestions.map((tag) => (
            <button key={tag.id} type="button" onClick={() => addTag(tag.name)}>
              <span className="research-tag-suggestion-copy"><strong>{tag.name}</strong><small>· {tag.noteCount} 篇笔记</small></span>
            </button>
          ))}
        </div>
      )}

      {error && <div className="research-form-error">{error}</div>}
      <button className="research-create-submit" type="button" disabled={!canSubmit} onClick={() => void submit()}>
        {saving ? <Loader2 className="spin" /> : editing ? '保存' : '创建并进入'}
      </button>
    </section>
  );

  if (presentation === 'dialog') {
    return (
      <div className="research-topic-dialog-overlay" onClick={onClose}>
        <section
          className="research-topic-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={editing ? '编辑专题' : '新建专题'}
          onClick={(event) => event.stopPropagation()}
        >
          <header className="research-topic-dialog-header">
            <div>
              <h2>{editing ? '编辑专题' : '新建专题'}</h2>
              <p>设置名称与标签范围</p>
            </div>
            <button type="button" onClick={onClose} aria-label="关闭" title="关闭">
              <X size={21} strokeWidth={2.5} />
            </button>
          </header>
          <div className="research-topic-dialog-body">{form}</div>
        </section>
      </div>
    );
  }

  return (
    <div className="investment-assistant-overlay research-topic-create-sheet-overlay" onClick={onClose}>
      <section
        className={`investment-assistant-sheet research-topic-half-sheet research-topic-create-sheet${fullscreen ? ' is-fullscreen' : ''}${continuingFlow ? ' is-flow-transition' : ''}`}
        style={{ bottom: 0, height: fullscreen ? 'var(--app-viewport-height)' : sheetHeight }}
        onClick={(event) => event.stopPropagation()}
        aria-label={editing ? '编辑专题' : '新建专题'}
      >
        <header className="investment-assistant-header research-topic-sheet-header">
          <button
            className="investment-assistant-icon-button"
            type="button"
            onClick={onBack}
            aria-label="返回投资专题"
            title="返回投资专题"
          >
            <ChevronLeft size={24} strokeWidth={2.5} />
          </button>
          <div className="investment-assistant-profile">
            <img className="investment-assistant-avatar" src={investmentAssistantAvatar} alt="投资助手头像" />
            <div className="investment-assistant-titles">
              <span className="investment-assistant-name research-topic-sheet-name">{editing ? '编辑专题' : '新建专题'}</span>
              <span className="investment-assistant-subtitle">设置名称与标签范围</span>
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
        <div className="research-topic-create-sheet-body">
          {form}
        </div>
      </section>
    </div>
  );
}
