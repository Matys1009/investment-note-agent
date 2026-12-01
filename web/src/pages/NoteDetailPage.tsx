import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import { routes } from '../routes';
import { ChevronLeft, Loader2, MoreVertical, Plus, X } from 'lucide-react';
import { deleteNote, fetchNote, Note, NoteChunk, parseTags, resolveAudioUrl, updateNote } from '../api/notes';
import { AudioPlayer } from '../components/AudioPlayer';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Markdown } from '../components/Markdown';
import { NoteActionSheet } from '../components/NoteActionSheet';
import { formatTimeLabel } from '../utils/time';
import { findNoteChunk, splitMarkdownByChunks } from '../utils/note-chunks';
import {
  clampSheetHeight,
  focusWithoutViewportScroll,
  useKeyboardBackdrop,
  useMobileKeyboardViewportSession,
  useMobileViewportHeight,
} from '../utils/mobile-viewport';
import { usePageScrollLock } from '../utils/page-scroll-lock';

const TAG_INPUT_MIN_WIDTH = 56;
const TAG_INPUT_DEFAULT_WIDTH = 104;
const TAG_INPUT_TO_SAVED_CHIP_WIDTH_DELTA = 24;


export function NoteDetailPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const chunkAnchor = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return params.get('chunkAnchor') ?? undefined;
  }, [location.search]);
  const chunkParam = useMemo(() => {
    const params = new URLSearchParams(location.search);
    const raw = params.get('chunk');
    if (raw === null) return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : undefined;
  }, [location.search]);
  const params = new URLSearchParams(location.search);
  const fromChat = params.get('from') === 'chat';
  const fromSearch = params.get('from') === 'search';
  const fromAssistant = params.get('from') === 'assistant';
  const fromCalendar = params.get('from') === 'calendar';
  const fromMemory = params.get('from') === 'memory';
  const fromTimeline = params.get('from') === 'timeline';
  const fromTopicResearch = params.get('from') === 'topic-research';
  const fromTopic = params.get('from') === 'topic';
  const topicId = params.get('topicId')?.trim() || undefined;
  const topicReturnPath = topicId ? routes.topicNotes(topicId) : routes.notes;
  const calendarDate = params.get('date');
  const calendarReturnPath = calendarDate && /^\d{4}-\d{2}-\d{2}$/.test(calendarDate)
    ? `${routes.noteCalendar}?date=${encodeURIComponent(calendarDate)}`
    : routes.noteCalendar;
  const [note, setNote] = useState<Note | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showActionSheet, setShowActionSheet] = useState(false);
  const [activeTab, setActiveTab] = useState<'content' | 'transcript'>(
    chunkAnchor || chunkParam !== undefined ? 'content' : 'transcript',
  );
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [editingTitle, setEditingTitle] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);
  const [showTagSheet, setShowTagSheet] = useState(false);
  const [tagDrafts, setTagDrafts] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [savingTags, setSavingTags] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);
  const [showTagInput, setShowTagInput] = useState(false);
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [tagInputActivated, setTagInputActivated] = useState(false);
  const [tagInputWidth, setTagInputWidth] = useState(TAG_INPUT_DEFAULT_WIDTH);
  const [tagInputLimitReached, setTagInputLimitReached] = useState(false);
  const tagInputRef = React.useRef<HTMLInputElement>(null);
  const tagInputMeasureRef = React.useRef<HTMLSpanElement>(null);
  const tagChipsRef = React.useRef<HTMLDivElement>(null);
  const lastValidTagInputRef = React.useRef('');
  const viewportHeight = useMobileViewportHeight(showTagSheet || showActionSheet || showConfirm);
  const keyboardBackdrop = useKeyboardBackdrop(showTagSheet);
  const keyboardViewportSession = useMobileKeyboardViewportSession(showTagSheet);
  usePageScrollLock(showTagSheet || showActionSheet || showConfirm);
  const titleInputRef = React.useRef<HTMLInputElement>(null);
  const targetChunk = useMemo(() => {
    if (!note?.chunks) return undefined;
    return findNoteChunk(note.chunks, { anchorId: chunkAnchor, chunkIndex: chunkParam });
  }, [note, chunkAnchor, chunkParam]);
  const tagSheetHeight = Math.min(560, clampSheetHeight(viewportHeight, {
    ratio: 0.75,
    preferredMin: 0,
    hardMin: 240,
    topGap: 12,
  }));

  useEffect(() => {
    if (!id) {
      setLoading(false);
      setError('缺少笔记 ID');
      return;
    }

    let cancelled = false;
    fetchNote(id)
      .then((n) => {
        if (!cancelled) {
          setNote(n);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '加载失败');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!targetChunk) return;
    if (note?.noteType === 'voice' && activeTab !== 'content') return;

    const timer = window.setTimeout(() => {
      let target: HTMLElement | undefined;
      if (targetChunk.anchorId) {
        target = Array.from(document.querySelectorAll<HTMLElement>('[data-chunk-anchor]'))
          .find((element) => element.dataset.chunkAnchor === targetChunk.anchorId);
      }
      if (!target && targetChunk.chunkIndex !== undefined) {
        target = Array.from(document.querySelectorAll<HTMLElement>('[data-chunk-index]'))
          .find((element) => Number(element.dataset.chunkIndex) === targetChunk.chunkIndex);
      }
      if (!target) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('chunk-highlight');
    }, 300);

    return () => {
      window.clearTimeout(timer);
      document.querySelectorAll('.note-detail-page .chunk-highlight').forEach((node) => {
        node.classList.remove('chunk-highlight');
      });
    };
  }, [targetChunk, note?.noteType, activeTab]);

  useEffect(() => {
    if (!showTagSheet || (!showTagInput && editingTag === null)) return;
    const frame = window.requestAnimationFrame(() => {
      focusWithoutViewportScroll(tagInputRef.current);
      if (editingTag === null) return;
      const measure = tagInputMeasureRef.current;
      const containerWidth = tagChipsRef.current?.clientWidth ?? 0;
      if (!measure) return;
      measure.textContent = editingTag;
      const measuredWidth = Math.max(
        TAG_INPUT_MIN_WIDTH,
        Math.ceil(measure.getBoundingClientRect().width) + TAG_INPUT_TO_SAVED_CHIP_WIDTH_DELTA,
      );
      setTagInputWidth(containerWidth > 0 ? Math.min(measuredWidth, containerWidth) : measuredWidth);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [showTagSheet, showTagInput, editingTag]);

  const handleBack = () => {
    if (fromCalendar) {
      navigate(calendarReturnPath);
    } else if (fromMemory) {
      navigate(routes.noteMemory);
    } else if (fromTimeline) {
      navigate(routes.noteTimeline);
    } else if (fromTopic) {
      navigate(topicReturnPath);
    } else if (fromTopicResearch) {
      navigate(routes.topicResearch);
    } else if (fromChat || fromSearch || fromAssistant) {
      navigate(-1);
    } else {
      window.location.href = routes.notes;
    }
  };

  const handleDelete = () => {
    setShowActionSheet(false);
    setShowConfirm(true);
  };

  const handleCopy = async () => {
    if (!note) return;
    const text = [note.title, note.contentMarkdown].filter(Boolean).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setShowActionSheet(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '复制失败');
    }
  };

  const handleContentDoubleClick = (event: React.MouseEvent<HTMLElement>) => {
    if (!id) return;
    const target = event.target as HTMLElement;
    if (target.closest('a, button, input, textarea, select')) return;
    navigate(routes.noteEdit(id));
  };

  const executeDelete = async () => {
    setShowConfirm(false);
    if (!id || !note) return;
    setDeleting(true);
    try {
      await deleteNote(id);
      window.location.href = fromCalendar
        ? calendarReturnPath
        : fromMemory
          ? routes.noteMemory
          : fromTimeline
            ? routes.noteTimeline
          : fromTopic
            ? topicReturnPath
          : fromTopicResearch
            ? routes.topicResearch
          : routes.notes;
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
      setDeleting(false);
    }
  };

  const startEditingTitle = () => {
    if (!note) return;
    setEditingTitle(note.title);
    setIsEditingTitle(true);
    setTimeout(() => titleInputRef.current?.focus(), 0);
  };

  const saveTitle = async () => {
    if (!id || !note) return;
    const trimmed = editingTitle.trim();
    if (!trimmed || trimmed === note.title) {
      setIsEditingTitle(false);
      return;
    }
    setSavingTitle(true);
    try {
      const updated = await updateNote(id, { title: trimmed });
      setNote(updated);
      setIsEditingTitle(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存标题失败');
    } finally {
      setSavingTitle(false);
    }
  };

  const cancelEditingTitle = () => {
    setIsEditingTitle(false);
  };

  const openTagSheet = (tagToEdit?: string) => {
    if (!note) return;
    setTagDrafts([...note.tags]);
    setTagInput(tagToEdit ?? '');
    setTagError(null);
    setEditingTag(tagToEdit ?? null);
    setShowTagInput(false);
    setTagInputActivated(Boolean(tagToEdit));
    setTagInputWidth(TAG_INPUT_DEFAULT_WIDTH);
    setTagInputLimitReached(false);
    lastValidTagInputRef.current = tagToEdit ?? '';
    setShowTagSheet(true);
  };

  const resetTagSheetState = () => {
    setShowTagSheet(false);
    setShowTagInput(false);
    setEditingTag(null);
    setTagInputActivated(false);
    setTagInput('');
    setTagInputWidth(TAG_INPUT_DEFAULT_WIDTH);
    setTagInputLimitReached(false);
    lastValidTagInputRef.current = '';
  };

  const collectTagDrafts = () => {
    const next = [...tagDrafts];

    if (editingTag !== null) {
      const editedTag = tagInput.trim();
      if (editedTag && editedTag !== editingTag) {
        const withoutOriginal = next.filter((tag) => tag !== editingTag);
        return withoutOriginal.includes(editedTag)
          ? withoutOriginal
          : next.map((tag) => (tag === editingTag ? editedTag : tag));
      }
      return next;
    }

    if (showTagInput) {
      const seen = new Set(next);
      parseTags(tagInput).forEach((tag) => {
        if (!seen.has(tag)) {
          seen.add(tag);
          next.push(tag);
        }
      });
    }

    return next;
  };

  const closeTagSheet = async () => {
    if (savingTags || !id || !note) return;

    const nextTags = collectTagDrafts();
    const unchanged = nextTags.length === note.tags.length
      && nextTags.every((tag, index) => tag === note.tags[index]);
    if (unchanged) {
      resetTagSheetState();
      return;
    }

    setTagDrafts(nextTags);
    setShowTagInput(false);
    setEditingTag(null);
    setTagInput('');
    setSavingTags(true);
    setTagError(null);
    try {
      const updated = await updateNote(id, { tags: nextTags });
      setNote(updated);
      resetTagSheetState();
    } catch (err) {
      setTagError(err instanceof Error ? err.message : '保存标签失败');
    } finally {
      setSavingTags(false);
    }
  };

  const updateTagInput = (nextValue: string, input?: HTMLInputElement) => {
    const measure = tagInputMeasureRef.current;
    const containerWidth = tagChipsRef.current?.clientWidth ?? 0;
    let nextWidth = nextValue ? TAG_INPUT_MIN_WIDTH : TAG_INPUT_DEFAULT_WIDTH;

    // Only the user's tag text participates in width limiting. The add button
    // label and the input placeholder are presentation text, not tag content.
    if (measure && nextValue) {
      measure.textContent = nextValue;
      nextWidth = Math.max(
        nextWidth,
        Math.ceil(measure.getBoundingClientRect().width) + TAG_INPUT_TO_SAVED_CHIP_WIDTH_DELTA,
      );
    } else if (measure) {
      measure.textContent = '';
    }

    if (containerWidth > 0 && nextWidth > containerWidth) {
      if (nextValue.length < lastValidTagInputRef.current.length) {
        lastValidTagInputRef.current = nextValue;
        setTagInput(nextValue);
        setTagInputWidth(containerWidth);
        setTagInputLimitReached(true);
        return;
      }
      if (input) input.value = lastValidTagInputRef.current;
      setTagInput(lastValidTagInputRef.current);
      setTagInputLimitReached(true);
      return;
    }

    lastValidTagInputRef.current = nextValue;
    setTagInput(nextValue);
    setTagInputWidth(nextWidth);
    setTagInputLimitReached(false);
  };

  const addTagDrafts = () => {
    const additions = parseTags(tagInput);
    if (additions.length === 0) return;
    setTagDrafts((current) => {
      const seen = new Set(current);
      const next = [...current];
      additions.forEach((tag) => {
        if (!seen.has(tag)) {
          seen.add(tag);
          next.push(tag);
        }
      });
      return next;
    });
    setTagInput('');
    lastValidTagInputRef.current = '';
    setTagInputWidth(TAG_INPUT_DEFAULT_WIDTH);
    setTagInputLimitReached(false);
    setTagError(null);
  };

  const startEditingTag = (tag: string) => {
    setEditingTag(tag);
    setShowTagInput(false);
    setTagInputActivated(true);
    setTagInput(tag);
    setTagError(null);
    setTagInputLimitReached(false);
    lastValidTagInputRef.current = tag;
  };

  const finishEditingTag = (save: boolean) => {
    if (save && editingTag !== null) {
      const nextTag = tagInput.trim();
      if (nextTag && nextTag !== editingTag) {
        setTagDrafts((current) => {
          const withoutOriginal = current.filter((tag) => tag !== editingTag);
          if (withoutOriginal.includes(nextTag)) return withoutOriginal;
          return current.map((tag) => (tag === editingTag ? nextTag : tag));
        });
      }
    }
    setEditingTag(null);
    setTagInput('');
    setTagInputWidth(TAG_INPUT_DEFAULT_WIDTH);
    setTagInputLimitReached(false);
    lastValidTagInputRef.current = '';
  };

  const removeTagDraft = (tag: string) => {
    setTagDrafts((current) => current.filter((item) => item !== tag));
  };

  const renderTagTextInput = (mode: 'add' | 'edit') => (
    <input
      ref={tagInputRef}
      type="text"
      value={tagInput}
      onChange={(e) => updateTagInput(e.target.value, e.currentTarget)}
      onCompositionEnd={(e) => updateTagInput(e.currentTarget.value, e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (mode === 'edit') {
            finishEditingTag(true);
          } else {
            addTagDrafts();
            setShowTagInput(false);
          }
        } else if (e.key === 'Escape') {
          if (mode === 'edit') {
            finishEditingTag(false);
          } else {
            setShowTagInput(false);
            setTagInput('');
            setTagInputLimitReached(false);
            lastValidTagInputRef.current = '';
          }
        }
      }}
      onBlur={() => {
        if (mode === 'edit') {
          finishEditingTag(true);
          return;
        }
        if (tagInput.trim()) addTagDrafts();
        setShowTagInput(false);
        setTagInput('');
        setTagInputLimitReached(false);
        lastValidTagInputRef.current = '';
      }}
      placeholder={mode === 'edit' ? '编辑标签' : '输入新标签'}
      aria-label={mode === 'edit' && editingTag ? `编辑标签 ${editingTag}` : undefined}
      className="tag-manage-input"
      style={{ width: `${tagInputWidth}px` }}
      disabled={savingTags}
    />
  );

  if (loading) {
    return (
      <main className="note-detail-page">
        <div className="state-box">
          <Loader2 className="spin" size={24} />
          <span>加载中...</span>
        </div>
      </main>
    );
  }

  if (error || !note) {
    return (
      <main className="note-detail-page">
        <header className="note-detail-header">
          <button type="button" className="back-button" onClick={handleBack} aria-label="返回">
            <ChevronLeft size={24} strokeWidth={2.5} />
          </button>
        </header>
        <div className="state-box error">
          <span>{error || '笔记不存在'}</span>
        </div>
      </main>
    );
  }

  return (
    <main className="note-detail-page">
      <header className="note-detail-header">
        <button type="button" className="back-button" onClick={handleBack} aria-label="返回">
          <ChevronLeft size={24} strokeWidth={2.5} />
        </button>
        <h1 className="note-detail-title">笔记详情</h1>
        <div className="note-detail-actions">
          <button
            type="button"
            className="note-more-button"
            onClick={() => setShowActionSheet(true)}
            aria-label="更多操作"
          >
            <MoreVertical size={22} strokeWidth={3} />
          </button>
        </div>
      </header>

      <article className="note-detail-content">
        {isEditingTitle ? (
          <div className="note-detail-heading-edit">
            <input
              ref={titleInputRef}
              type="text"
              value={editingTitle}
              onChange={(e) => setEditingTitle(e.target.value)}
              onBlur={saveTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveTitle();
                if (e.key === 'Escape') cancelEditingTitle();
              }}
              disabled={savingTitle}
              className="note-detail-heading-input"
            />
            {savingTitle && <Loader2 className="spin" size={18} />}
          </div>
        ) : (
          <h2
            className="note-detail-heading note-detail-heading--editable"
            onClick={startEditingTitle}
            title="点击编辑标题"
          >
            {note.title}
          </h2>
        )}

        <div className="note-detail-meta">
          <span>创建于 {formatTimeLabel(note.createdAt)}</span>
          <span>更新于 {formatTimeLabel(note.updatedAt)}</span>
          {note.status !== 'active' && (
            <span className="status-badge">{note.status}</span>
          )}
        </div>

        <div className="note-detail-tags">
          <button
            className="note-detail-tag-add"
            type="button"
            onClick={() => openTagSheet()}
            aria-label="管理标签"
          >
            <Plus size={18} strokeWidth={2.8} />
          </button>
          {note.tags.map((tag) => (
            <span
              key={tag}
              className="tag-pill note-detail-tag-pill--editable"
              onDoubleClick={() => openTagSheet(tag)}
              title="双击编辑标签"
            >
              {tag}
            </span>
          ))}
        </div>

        {note.noteType === 'voice' && note.audioPath && (
          <AudioPlayer src={resolveAudioUrl(note.audioPath) ?? ''} />
        )}

        {(note.noteType === 'text' || (note.noteType === 'voice' && note.transcript)) && (
          <div className="note-tabs">
            {note.noteType === 'voice' && (
              <button
                className={`note-tab ${activeTab === 'transcript' ? 'active' : ''}`}
                onClick={() => setActiveTab('transcript')}
                type="button"
              >
                录音原文
              </button>
            )}
            <button
              className={`note-tab ${note.noteType === 'text' || activeTab === 'content' ? 'active' : ''}`}
              onClick={() => setActiveTab('content')}
              type="button"
            >
              笔记内容
            </button>
          </div>
        )}

        {note.noteType === 'voice' && activeTab === 'transcript' && note.transcript ? (
          <section className="transcript-section">
            <pre>{note.transcript}</pre>
          </section>
        ) : (
          <section
            className="markdown-section note-detail-editable-content"
            onDoubleClick={handleContentDoubleClick}
            title="双击编辑笔记"
          >
            {note.contentMarkdown ? (
              renderAnchoredMarkdown(note.contentMarkdown, note.chunks ?? [])
            ) : (
              <p className="empty-content">暂无正文</p>
            )}
          </section>
        )}
      </article>

      {showTagSheet && (
        <div
          className={`tag-manage-sheet-overlay${keyboardBackdrop.visible ? ' has-keyboard-backdrop' : ''}`}
          onClick={() => void closeTagSheet()}
          onPointerDownCapture={keyboardViewportSession.handlers.onPointerDownCapture}
          onFocusCapture={(event) => {
            keyboardBackdrop.onFocusCapture(event);
            keyboardViewportSession.handlers.onFocusCapture(event);
          }}
          onBlurCapture={(event) => {
            keyboardBackdrop.onBlurCapture(event);
            keyboardViewportSession.handlers.onBlurCapture(event);
          }}
        >
          <div className="tag-manage-sheet-backdrop" aria-hidden="true" />
          <section
            className={`tag-manage-sheet note-detail-tag-manage-sheet${tagInputActivated ? ' has-input-session' : ''}`}
            style={{ height: tagSheetHeight, maxHeight: tagSheetHeight }}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="tag-manage-header">
              <h3>标签管理</h3>
              <button
                className="tag-manage-close"
                type="button"
                onClick={() => void closeTagSheet()}
                disabled={savingTags}
                aria-label="关闭"
              >
                <X size={18} />
              </button>
            </header>
            <div className="tag-manage-body">
              <div className="tag-manage-chips" ref={tagChipsRef}>
                {tagDrafts.map((tag) => (
                  <React.Fragment key={tag}>
                    {editingTag === tag ? renderTagTextInput('edit') : (
                      <span
                        className="tag-manage-chip"
                        onDoubleClick={() => startEditingTag(tag)}
                        title="双击编辑标签"
                      >
                        <span className="tag-manage-chip-label">{tag}</span>
                        <button
                          type="button"
                          onClick={() => removeTagDraft(tag)}
                          disabled={savingTags}
                          aria-label={`删除标签 ${tag}`}
                        >
                          <X size={14} />
                        </button>
                      </span>
                    )}
                  </React.Fragment>
                ))}
                {editingTag === null && (showTagInput ? renderTagTextInput('add') : (
                  <button
                    className="tag-manage-add-new"
                    type="button"
                    onClick={() => {
                      setTagInputActivated(true);
                      setTagInputWidth(TAG_INPUT_DEFAULT_WIDTH);
                      setTagInputLimitReached(false);
                      lastValidTagInputRef.current = '';
                      setShowTagInput(true);
                    }}
                    disabled={savingTags}
                  >
                    新增...
                  </button>
                ))}
                <span
                  ref={tagInputMeasureRef}
                  className="tag-manage-input-measure"
                  aria-hidden="true"
                />
              </div>
              {tagInputLimitReached && (
                <p className="tag-manage-limit-hint" role="status">
                  单个标签长度已达到上限
                </p>
              )}
              {tagError && <p className="tag-manage-error">{tagError}</p>}
            </div>
          </section>
        </div>
      )}

      {showActionSheet && (
        <NoteActionSheet
          noteId={note.id}
          deleting={deleting}
          onClose={() => setShowActionSheet(false)}
          onCopy={handleCopy}
          onDelete={handleDelete}
        />
      )}

      <ConfirmDialog
        open={showConfirm}
        onConfirm={executeDelete}
        onCancel={() => setShowConfirm(false)}
      >
        确定要删除笔记 <span className="confirm-note-title">{note.title}</span> 吗？
      </ConfirmDialog>
    </main>
  );
}

function renderAnchoredMarkdown(source: string, chunks: NoteChunk[]) {
  const parts = splitMarkdownByChunks(source, chunks);
  return parts.map((part, index) => (
    <div
      key={`${part.anchorId ?? 'part'}-${index}`}
      className={part.anchorId ? 'note-chunk-block' : undefined}
      data-chunk-anchor={part.anchorId}
      data-chunk-index={part.chunkIndex}
    >
      <Markdown source={part.content} />
    </div>
  ));
}
