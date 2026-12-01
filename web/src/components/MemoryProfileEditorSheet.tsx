import {
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  BarChart3,
  Check,
  ChevronDown,
  MessageCircle,
  Pencil,
  Plus,
  ShieldCheck,
  Target,
  Telescope,
  Trash2,
  X,
} from 'lucide-react';
import { usePageScrollLock } from '../utils/page-scroll-lock';

export const MEMORY_PROFILE_CATEGORIES = [
  '回答偏好',
  '分析偏好',
  '长期关注',
  '当前目标',
  '用户边界',
] as const;

export type MemoryProfileCategory = typeof MEMORY_PROFILE_CATEGORIES[number];

const CATEGORY_DESCRIPTIONS: Record<MemoryProfileCategory, string> = {
  回答偏好: '回答的语言、结构与表达方式',
  分析偏好: '研究框架、分析顺序与关注指标',
  长期关注: '持续跟踪的市场、行业与公司',
  当前目标: '正在跨会话推进的研究任务',
  用户边界: '系统需要长期遵守的使用边界',
};

export interface MemoryProfileEditorItem {
  memoryId?: string;
  content: string;
}

interface MemoryProfileEditorSheetProps {
  mode: 'add' | 'edit';
  initialCategory: string;
  initialItems: MemoryProfileEditorItem[];
  onSave: (value: {
    category: MemoryProfileCategory;
    items: MemoryProfileEditorItem[];
  }) => void;
  onCancel: () => void;
}

interface CategoryPickerPosition {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
}

interface DraftMemoryItem extends MemoryProfileEditorItem {
  draftId: number;
}

function CategoryIcon({ category }: { category: MemoryProfileCategory }) {
  const props = { size: 19, strokeWidth: 2.15, 'aria-hidden': true as const };
  if (category === '回答偏好') return <MessageCircle {...props} />;
  if (category === '分析偏好') return <BarChart3 {...props} />;
  if (category === '长期关注') return <Telescope {...props} />;
  if (category === '当前目标') return <Target {...props} />;
  return <ShieldCheck {...props} />;
}

export function MemoryProfileEditorSheet({
  mode,
  initialCategory,
  initialItems,
  onSave,
  onCancel,
}: MemoryProfileEditorSheetProps) {
  const normalizedCategory = MEMORY_PROFILE_CATEGORIES.includes(initialCategory as MemoryProfileCategory)
    ? initialCategory as MemoryProfileCategory
    : MEMORY_PROFILE_CATEGORIES[0];
  const nextDraftIdRef = useRef(initialItems.length);
  const [category, setCategory] = useState<MemoryProfileCategory>(normalizedCategory);
  const [items, setItems] = useState<DraftMemoryItem[]>(() => {
    const source = initialItems.length > 0 ? initialItems : [{ content: '' }];
    return source.map((item, index) => ({ ...item, draftId: index }));
  });
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [categoryPickerPosition, setCategoryPickerPosition] = useState<CategoryPickerPosition | null>(null);
  const categoryButtonRef = useRef<HTMLButtonElement | null>(null);
  const textareaRefs = useRef(new Map<number, HTMLTextAreaElement>());
  usePageScrollLock(true);
  usePageScrollLock(categoryPickerOpen);

  const updateCategoryPickerPosition = () => {
    const button = categoryButtonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const viewportBottom = window.visualViewport
      ? window.visualViewport.offsetTop + window.visualViewport.height
      : window.innerHeight;
    setCategoryPickerPosition({
      left: rect.left,
      top: rect.bottom + 6,
      width: rect.width,
      maxHeight: Math.max(120, viewportBottom - rect.bottom - 14),
    });
  };

  useLayoutEffect(() => {
    if (!categoryPickerOpen) return;
    updateCategoryPickerPosition();
    const visualViewport = window.visualViewport;
    window.addEventListener('resize', updateCategoryPickerPosition);
    window.addEventListener('scroll', updateCategoryPickerPosition, true);
    visualViewport?.addEventListener('resize', updateCategoryPickerPosition);
    visualViewport?.addEventListener('scroll', updateCategoryPickerPosition);
    return () => {
      window.removeEventListener('resize', updateCategoryPickerPosition);
      window.removeEventListener('scroll', updateCategoryPickerPosition, true);
      visualViewport?.removeEventListener('resize', updateCategoryPickerPosition);
      visualViewport?.removeEventListener('scroll', updateCategoryPickerPosition);
    };
  }, [categoryPickerOpen]);

  const canSave = items.length === 0
    ? mode === 'edit'
    : items.every((item) => Boolean(item.content.trim()));

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSave) return;
    onSave({
      category,
      items: items.map(({ memoryId, content }) => ({
        memoryId,
        content: content.trim(),
      })),
    });
  };

  const addItem = () => {
    const draftId = nextDraftIdRef.current + 1;
    nextDraftIdRef.current = draftId;
    flushSync(() => {
      setItems((current) => [...current, { draftId, content: '' }]);
    });
    const textarea = textareaRefs.current.get(draftId);
    if (!textarea) return;
    textarea.focus({ preventScroll: true });
    window.requestAnimationFrame(() => {
      textarea.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    });
  };

  return (
    <>
      {createPortal(
        <div className="memory-profile-editor-overlay" onClick={onCancel}>
          <form
            className="memory-profile-editor-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="memory-profile-editor-title"
            onSubmit={handleSubmit}
            onClick={(event) => event.stopPropagation()}
          >
            <header className="memory-profile-editor-header">
              <span className={`memory-profile-editor-header-icon ${mode}`}>
                {mode === 'add'
                  ? <Plus size={22} strokeWidth={2.4} aria-hidden="true" />
                  : <Pencil size={20} strokeWidth={2.2} aria-hidden="true" />}
              </span>
              <div>
                <div className="memory-profile-editor-title-row">
                  <h3 id="memory-profile-editor-title">{mode === 'add' ? '新增画像分类' : '编辑记忆'}</h3>
                  {mode === 'edit' && (
                    <span className="memory-profile-editor-header-category">{category}</span>
                  )}
                </div>
                <p>{mode === 'add' ? '选择分类并添加需要跨对话长期保留的信息' : '管理该分类下的全部记忆条目'}</p>
              </div>
              <button type="button" aria-label="关闭" onClick={onCancel}>
                <X size={19} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </header>

            <div className="memory-profile-editor-body">
              {mode === 'add' && (
                <div className="memory-profile-editor-field">
                  <div className="memory-profile-editor-label-row">
                    <span>记忆分类</span>
                    <small>选择最匹配的分类</small>
                  </div>
                  <button
                    ref={categoryButtonRef}
                    type="button"
                    className="memory-profile-editor-select"
                    aria-label="记忆分类"
                    aria-haspopup="dialog"
                    aria-expanded={categoryPickerOpen}
                    onClick={() => {
                      updateCategoryPickerPosition();
                      setCategoryPickerOpen(true);
                    }}
                  >
                    <span className={`memory-profile-editor-category-icon tone-${MEMORY_PROFILE_CATEGORIES.indexOf(category)}`}>
                      <CategoryIcon category={category} />
                    </span>
                    <span className="memory-profile-editor-category-copy">
                      <strong>{category}</strong>
                      <small>{CATEGORY_DESCRIPTIONS[category]}</small>
                    </span>
                    <ChevronDown size={19} aria-hidden="true" />
                  </button>
                </div>
              )}

              <fieldset className="memory-profile-editor-items">
                <legend>
                  <span>记忆内容 <em>{items.length}条</em></span>
                  <button type="button" onClick={addItem}>
                    <Plus size={15} aria-hidden="true" />
                    新增记忆
                  </button>
                </legend>
                {items.length === 0 && (
                  <div className="memory-profile-editor-empty">
                    <span><Trash2 size={20} strokeWidth={2} aria-hidden="true" /></span>
                    <div>
                      <strong>该分类将保留为空</strong>
                      <p>保存后将删除全部记忆，但不会删除分类</p>
                    </div>
                  </div>
                )}
                {items.map((item, index) => (
                  <div className="memory-profile-editor-item" key={item.draftId}>
                    <header>
                      <span>{String(index + 1).padStart(2, '0')}</span>
                      <small>{item.memoryId ? '已有记忆' : '新增记忆'}</small>
                      <button
                        type="button"
                        aria-label={`删除第 ${index + 1} 条记忆`}
                        onClick={() => setItems((current) => current.filter(
                          (candidate) => candidate.draftId !== item.draftId,
                        ))}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </header>
                    <textarea
                      ref={(element) => {
                        if (element) textareaRefs.current.set(item.draftId, element);
                        else textareaRefs.current.delete(item.draftId);
                      }}
                      aria-label={`记忆内容 ${index + 1}`}
                      placeholder="输入一条完整、清晰且长期有效的记忆"
                      value={item.content}
                      onChange={(event) => setItems((current) => current.map((candidate) => (
                        candidate.draftId === item.draftId
                          ? { ...candidate, content: event.target.value }
                          : candidate
                      )))}
                    />
                  </div>
                ))}
              </fieldset>
            </div>

            <div className="memory-profile-editor-actions">
              <button type="button" className="secondary" onClick={onCancel}>取消</button>
              <button type="submit" className="primary" aria-label="保存" disabled={!canSave}>
                {mode === 'add' ? '创建画像分类' : '保存'}
              </button>
            </div>
          </form>
        </div>,
        document.body,
      )}
      {categoryPickerOpen && createPortal(
        <div
          className="memory-profile-category-overlay"
          onClick={() => setCategoryPickerOpen(false)}
        >
          <section
            className="memory-profile-category-menu"
            role="dialog"
            aria-modal="true"
            aria-label="选择记忆分类"
            style={categoryPickerPosition ?? undefined}
            onClick={(event) => event.stopPropagation()}
          >
            <header className="memory-profile-category-header">
              <div>
                <strong>选择记忆分类</strong>
                <span>每条记忆归属于一个分类</span>
              </div>
              <button type="button" aria-label="关闭分类选择" onClick={() => setCategoryPickerOpen(false)}>
                <X size={18} aria-hidden="true" />
              </button>
            </header>
            <div role="radiogroup" aria-label="记忆分类选项" className="memory-profile-category-options">
              {MEMORY_PROFILE_CATEGORIES.map((option, index) => (
                <button
                  type="button"
                  role="radio"
                  aria-label={option}
                  aria-checked={category === option}
                  className={`memory-profile-category-option tone-${index}`}
                  key={option}
                  onClick={() => {
                    setCategory(option);
                    setCategoryPickerOpen(false);
                  }}
                >
                  <span className="memory-profile-category-option-icon">
                    <CategoryIcon category={option} />
                  </span>
                  <span className="memory-profile-category-option-copy">
                    <strong>{option}</strong>
                    <small>{CATEGORY_DESCRIPTIONS[option]}</small>
                  </span>
                  <span className="memory-profile-category-option-check">
                    <Check size={15} strokeWidth={2.8} aria-hidden="true" />
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
