import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { MilkdownProvider } from '@milkdown/react';

import { routes } from '../routes';
import { ArrowLeft, ChevronLeft, Loader2, Save } from 'lucide-react';
import { MobileMarkdownEditor, type MobileMarkdownEditorHandle } from '../components/MobileMarkdownEditor';
import { MobileMarkdownToolbar, SourceMarkdownToolbar } from '../components/NoteEditorSheet';
import {
  createNote,
  CreateNoteInput,
  fetchNote,
  updateNote,
  UpdateNoteInput,
} from '../api/notes';
import { continueMarkdownList } from '../utils/markdown-source-edit';
import { useMobileKeyboardViewportSession } from '../utils/mobile-viewport';

function isNewNotePath(pathname: string): boolean {
  return pathname.endsWith('/new');
}

export function NoteEditPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const isNew = isNewNotePath(location.pathname);

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [contentMode, setContentMode] = useState<'edit' | 'source'>('edit');
  const [audioPath, setAudioPath] = useState('');
  const [transcript, setTranscript] = useState('');
  const [noteType, setNoteType] = useState<'text' | 'voice'>('text');
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editorRef = useRef<MobileMarkdownEditorHandle>(null);
  const sourceInputRef = useRef<HTMLTextAreaElement>(null);
  const sourceSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const keyboardViewportSession = useMobileKeyboardViewportSession(true, true);

  useLayoutEffect(() => {
    const selection = sourceSelectionRef.current;
    const textarea = sourceInputRef.current;
    if (!selection || !textarea || contentMode !== 'source') return;
    sourceSelectionRef.current = null;
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(selection.start, selection.end);
  }, [content, contentMode]);

  useEffect(() => {
    if (isNew || !id) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    fetchNote(id)
      .then((note) => {
        if (cancelled) return;
        setContent(note.contentMarkdown);
        setAudioPath(note.audioPath ?? '');
        setTranscript(note.transcript ?? '');
        setNoteType(note.noteType);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '加载失败');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [id, isNew]);

  const handleSave = async () => {
    if (isNew && !title.trim()) {
      setError('请输入标题');
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const contentMarkdown = contentMode === 'source'
        ? content
        : editorRef.current?.getMarkdown() ?? content;
      if (isNew) {
        const input: CreateNoteInput = {
          noteType: noteType,
          sourceType: 'user',
          title: title.trim(),
          tags: [],
          contentMarkdown,
          ...(noteType === 'voice' && {
            audioPath: audioPath || null,
            transcript: transcript || null,
            status: 'draft' as const,
          }),
        };
        const note = await createNote(input);
        window.location.href = routes.noteDetail(note.id);
      } else if (id) {
        const input: UpdateNoteInput = {
          contentMarkdown,
        };
        const note = await updateNote(id, input);
        window.location.href = routes.noteDetail(note.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <main className="note-edit-fullscreen-page note-edit-loading-page">
        <div className="state-box">
          <Loader2 className="spin" size={24} />
          <span>加载中...</span>
        </div>
      </main>
    );
  }

  const showSource = () => {
    setContent(editorRef.current?.getMarkdown() ?? content);
    setContentMode('source');
  };

  const showEditor = () => {
    editorRef.current?.setMarkdown(content);
    setContentMode('edit');
  };

  const handleSourceKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key !== 'Enter'
      || event.shiftKey
      || event.altKey
      || event.ctrlKey
      || event.metaKey
      || event.nativeEvent.isComposing
    ) return;

    const textarea = event.currentTarget;
    const edit = continueMarkdownList(
      textarea.value,
      textarea.selectionStart,
      textarea.selectionEnd,
    );
    if (!edit) return;

    event.preventDefault();
    sourceSelectionRef.current = { start: edit.selectionStart, end: edit.selectionEnd };
    setContent(edit.value);
  };

  if (!isNew && id) {
    return (
      <MilkdownProvider>
        <main className="note-edit-fullscreen-page" {...keyboardViewportSession.handlers}>
          <section className="note-editor-sheet is-fullscreen note-edit-fullscreen-sheet">
            <header className="note-edit-fullscreen-header">
              <button
                type="button"
                className="back-button"
                onClick={() => navigate(routes.noteDetail(id))}
                aria-label="返回笔记详情"
              >
                <ChevronLeft size={24} strokeWidth={2.5} />
              </button>
              <h1 className="note-edit-fullscreen-title">编辑笔记</h1>
            </header>
            <div className="note-editor-sheet-body note-edit-fullscreen-body">
              <div className="note-edit-editor-pane" hidden={contentMode !== 'edit'}>
                <MobileMarkdownEditor
                  ref={editorRef}
                  value={content}
                  onChange={setContent}
                  disabled={saving}
                  placeholder="写下你的投资想法..."
                />
              </div>
              <div className="note-edit-source-pane" hidden={contentMode !== 'source'}>
                <textarea
                  ref={sourceInputRef}
                  className="note-edit-source-input"
                  aria-label="Markdown 源码"
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  onKeyDown={handleSourceKeyDown}
                  placeholder="在这里编辑 Markdown 源码..."
                  disabled={saving}
                  spellCheck={false}
                />
              </div>
              {error && <div className="note-editor-error">{error}</div>}
            </div>

            <footer className="note-editor-toolbar">
              <div className="note-edit-footer-tools">
                {contentMode === 'edit' ? (
                  <>
                    <button
                      type="button"
                      className="note-edit-mode-button"
                      onClick={showSource}
                    >
                      源格式
                    </button>
                    <MobileMarkdownToolbar disabled={saving} />
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="note-edit-mode-button"
                      onClick={showEditor}
                    >
                      可视化
                    </button>
                    <SourceMarkdownToolbar
                      disabled={saving}
                      textareaRef={sourceInputRef}
                      value={content}
                      onChange={setContent}
                    />
                  </>
                )}
              </div>
              <button
                className="note-editor-submit"
                onClick={handleSave}
                disabled={saving}
                type="button"
              >
                {saving ? '保存中...' : '完成'}
              </button>
            </footer>
          </section>
        </main>
      </MilkdownProvider>
    );
  }

  return (
    <MilkdownProvider>
      <main className="note-edit-page" {...keyboardViewportSession.handlers}>
      <header className="note-edit-header">
        <a className="icon-button" href={id ? routes.noteDetail(id) : routes.notes} aria-label="返回">
          <ArrowLeft size={20} strokeWidth={2.5} />
        </a>
        <h1 className="note-edit-title">
          {isNew ? '新建文本笔记' : '编辑笔记'}
        </h1>
        <div className="note-edit-actions">
          <button
            className="action-button primary"
            onClick={handleSave}
            disabled={saving}
          >
            {saving ? (
              <Loader2 className="spin" size={16} />
            ) : (
              <Save size={16} />
            )}
            <span>保存</span>
          </button>
        </div>
      </header>

      {error && (
        <div className="note-edit-error">
          <span>{error}</span>
        </div>
      )}

      <section className="note-edit-form">
        {isNew && (
          <div className="form-field">
            <label>笔记类型</label>
            <div className="note-type-toggle">
              <button
                className={noteType === 'text' ? 'active' : ''}
                onClick={() => setNoteType('text')}
                type="button"
              >
                文本
              </button>
              <button
                className={noteType === 'voice' ? 'active' : ''}
                onClick={() => setNoteType('voice')}
                type="button"
              >
                语音
              </button>
            </div>
          </div>
        )}

        <div className="form-field">
          <label>标题</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="请输入笔记标题"
            className="title-input"
          />
        </div>

        <div className="form-field content-field">
          <div className="markdown-editor-header">
            <label>正文</label>
          </div>
          <div className="note-edit-rich-editor">
            <div className="note-edit-editor-pane" hidden={contentMode !== 'edit'}>
              <MobileMarkdownEditor
                ref={editorRef}
                value={content}
                onChange={setContent}
                disabled={saving}
                placeholder="写下你的投资想法..."
              />
            </div>
            <div className="note-edit-source-pane" hidden={contentMode !== 'source'}>
              <textarea
                ref={sourceInputRef}
                className="note-edit-source-input"
                aria-label="Markdown 源码"
                value={content}
                onChange={(event) => setContent(event.target.value)}
                onKeyDown={handleSourceKeyDown}
                placeholder="在这里编辑 Markdown 源码..."
                disabled={saving}
                spellCheck={false}
              />
            </div>
            <div className="note-editor-toolbar note-edit-editor-toolbar">
              <div className="note-edit-footer-tools">
                {contentMode === 'edit' ? (
                  <>
                    <button
                      type="button"
                      className="note-edit-mode-button"
                      onClick={showSource}
                      disabled={saving}
                    >
                      源格式
                    </button>
                    <MobileMarkdownToolbar disabled={saving} />
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="note-edit-mode-button"
                      onClick={showEditor}
                      disabled={saving}
                    >
                      可视化
                    </button>
                    <SourceMarkdownToolbar
                      disabled={saving}
                      textareaRef={sourceInputRef}
                      value={content}
                      onChange={setContent}
                    />
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
      </main>
    </MilkdownProvider>
  );
}
