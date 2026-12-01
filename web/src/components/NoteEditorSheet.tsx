import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Code2, Link, List, ListOrdered, Maximize2, Minimize2, Plus, Quote, Table2, X } from 'lucide-react';
import { MilkdownProvider, useInstance } from '@milkdown/react';
import { editorViewCtx, type CmdKey } from '@milkdown/core';
import { lift } from '@milkdown/prose/commands';
import { TextSelection } from '@milkdown/prose/state';
import { insertTableCommand } from '@milkdown/preset-gfm';
import {
  blockquoteSchema,
  createCodeBlockCommand,
  headingSchema,
  insertHrCommand,
  linkSchema,
  paragraphSchema,
  strongSchema,
  toggleStrongCommand,
  turnIntoTextCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from '@milkdown/preset-commonmark';
import { callCommand } from '@milkdown/utils';
import { createNote, CreateNoteInput } from '../api/notes';
import {
  beginMobileKeyboardViewportSession,
  clampSheetHeight,
  getMobileViewportHeight,
  restoreMobileViewportAfterKeyboardDismissal,
  useKeyboardBackdrop,
  useMobileViewportHeight,
} from '../utils/mobile-viewport';
import { usePageScrollLock } from '../utils/page-scroll-lock';
import { MobileMarkdownEditor, type MobileMarkdownEditorHandle } from './MobileMarkdownEditor';
import { MarkdownTableSizePicker } from './MarkdownTableSizePicker';
import {
  applyMarkdownBlockFormat,
  continueMarkdownList,
  createMarkdownTable,
  insertMarkdownBlock,
  type MarkdownSourceEdit,
  wrapMarkdownSelection,
} from '../utils/markdown-source-edit';

interface NoteEditorSheetProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

function isNoteEditorTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target.isContentEditable
    || Boolean(target.closest('[contenteditable="true"]'));
}

export function NoteEditorSheet({ open, onClose, onCreated }: NoteEditorSheetProps) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [contentMode, setContentMode] = useState<'edit' | 'source'>('edit');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const viewportHeight = useMobileViewportHeight(open);
  const keyboardBackdrop = useKeyboardBackdrop(open);
  usePageScrollLock(open);
  const editorRef = useRef<MobileMarkdownEditorHandle>(null);
  const sourceInputRef = useRef<HTMLTextAreaElement>(null);
  const sourceSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const inputFocusViewportHeightRef = useRef(viewportHeight);
  const keyboardSessionPreparedRef = useRef(false);
  const fullscreenHandledOnPointerDownRef = useRef(false);
  const backdropPointerStartedRef = useRef<boolean | null>(null);

  useLayoutEffect(() => {
    const selection = sourceSelectionRef.current;
    const textarea = sourceInputRef.current;
    if (!selection || !textarea || contentMode !== 'source') return;
    sourceSelectionRef.current = null;
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(selection.start, selection.end);
  }, [content, contentMode]);

  useEffect(() => {
    if (!open) {
      setTitle('');
      setContent('');
      setContentMode('edit');
      setError(null);
      setSaving(false);
      setFullscreen(false);
      setInputFocused(false);
    }
  }, [open]);

  const handleSubmit = async () => {
    if (!title.trim()) {
      setError('请输入标题');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const input: CreateNoteInput = {
        noteType: 'text',
        sourceType: 'user',
        title: title.trim(),
        tags: [],
        contentMarkdown: contentMode === 'source'
          ? content
          : editorRef.current?.getMarkdown() ?? content,
      };
      await createNote(input);
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
      setSaving(false);
    }
  };

  if (!open) return null;

  const normalSheetHeight = clampSheetHeight(viewportHeight, {
    ratio: 0.62,
    preferredMin: 360,
    hardMin: 280,
    topGap: 12,
  });
  const keyboardVisible = inputFocused && viewportHeight < inputFocusViewportHeightRef.current - 80;
  const sheetHeight = fullscreen || keyboardVisible ? viewportHeight : normalSheetHeight;

  useEffect(() => {
    if (keyboardVisible) {
      keyboardBackdrop.show();
      return;
    }

    // Android's system back button and iOS's keyboard dismissal control can
    // close the keyboard without blurring the editor. Once the viewport has
    // recovered, the keyboard backdrop must be removed independently of focus.
    keyboardBackdrop.hideAfterDismissal();
  }, [keyboardBackdrop.hideAfterDismissal, keyboardBackdrop.show, keyboardVisible]);

  const showSource = () => {
    setContent(editorRef.current?.getMarkdown() ?? content);
    setContentMode('source');
  };

  const showEditor = () => {
    editorRef.current?.setMarkdown(content);
    setContentMode('edit');
  };

  const handleFullscreenPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    fullscreenHandledOnPointerDownRef.current = false;
    const activeElement = document.activeElement;
    const sheet = event.currentTarget.closest('.note-editor-sheet');
    if (
      !(activeElement instanceof HTMLElement)
      || !sheet?.contains(activeElement)
      || !isNoteEditorTextEntry(activeElement)
    ) return;

    // Commit the toggle before dismissing the keyboard. Mobile browsers can
    // move the sheet under the finger during dismissal and lose or retarget the
    // eventual click, so this pointer down is the reliable interaction point.
    event.preventDefault();
    fullscreenHandledOnPointerDownRef.current = true;
    setFullscreen((value) => !value);
    activeElement.blur();
  };

  const handleFullscreenToggle = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (fullscreenHandledOnPointerDownRef.current) {
      fullscreenHandledOnPointerDownRef.current = false;
      return;
    }

    setFullscreen((value) => !value);

    const activeElement = document.activeElement;
    const sheet = event.currentTarget.closest('.note-editor-sheet');
    if (
      activeElement instanceof HTMLElement
      && sheet?.contains(activeElement)
      && isNoteEditorTextEntry(activeElement)
    ) {
      activeElement.blur();
    }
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

  return (
    <MilkdownProvider>
      <div
        className={`note-editor-overlay${keyboardBackdrop.visible ? ' has-keyboard-backdrop' : ''}`}
        onPointerDownCapture={(event) => {
          backdropPointerStartedRef.current = event.target === event.currentTarget;
        }}
        onPointerCancel={() => {
          backdropPointerStartedRef.current = null;
        }}
        onClickCapture={(event) => {
          if (event.target !== event.currentTarget) {
            backdropPointerStartedRef.current = null;
          }
        }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;

          const startedOnBackdrop = backdropPointerStartedRef.current;
          backdropPointerStartedRef.current = null;
          if (startedOnBackdrop === false) return;
          onClose();
        }}
      >
        <div
          className={`note-editor-sheet${fullscreen ? ' is-fullscreen' : ''}${keyboardVisible ? ' is-keyboard-open' : ''}`}
          style={{ bottom: 0, height: sheetHeight, maxHeight: sheetHeight }}
          onClick={(e) => e.stopPropagation()}
          onPointerDownCapture={(event) => {
            if (!isNoteEditorTextEntry(event.target) || keyboardVisible) return;

            // Pointer down runs before iOS Safari starts panning/resizing for
            // the keyboard. Capture the uncompressed viewport here; focus can
            // arrive after Safari has already exposed the smaller viewport.
            inputFocusViewportHeightRef.current = Math.max(
              inputFocusViewportHeightRef.current,
              getMobileViewportHeight(),
            );
            beginMobileKeyboardViewportSession(inputFocusViewportHeightRef.current);
            keyboardSessionPreparedRef.current = true;
          }}
          onFocusCapture={(event) => {
            if (!isNoteEditorTextEntry(event.target)) return;
            if (!inputFocused) {
              inputFocusViewportHeightRef.current = Math.max(
                inputFocusViewportHeightRef.current,
                getMobileViewportHeight(),
              );
              if (!keyboardSessionPreparedRef.current) {
                beginMobileKeyboardViewportSession(inputFocusViewportHeightRef.current);
              }
            }
            keyboardSessionPreparedRef.current = false;
            setInputFocused(true);
          }}
          onBlurCapture={(event) => {
            if (!inputFocused && !isNoteEditorTextEntry(event.target)) return;
            const nextTarget = event.relatedTarget;
            if (isNoteEditorTextEntry(nextTarget) && event.currentTarget.contains(nextTarget as Node)) return;

            restoreMobileViewportAfterKeyboardDismissal(inputFocusViewportHeightRef.current);
            // Safari fires blur before visualViewport has returned to its
            // pre-keyboard height. Keep the recorded height active through the
            // current event turn so the overlay cannot collapse to the stale
            // keyboard viewport while the keyboard is dismissing.
            window.setTimeout(() => {
              if (!isNoteEditorTextEntry(document.activeElement)) {
                keyboardSessionPreparedRef.current = false;
                setInputFocused(false);
              }
            }, 0);
          }}
        >
          <header className="note-editor-sheet-header">
            <div className="note-editor-header-actions">
              <button
                className="note-editor-header-action"
                onPointerDown={handleFullscreenPointerDown}
                onClick={handleFullscreenToggle}
                aria-label={fullscreen ? '退出全屏' : '扩展到全屏'}
                title={fullscreen ? '退出全屏' : '扩展到全屏'}
                type="button"
                disabled={saving}
              >
                {fullscreen
                  ? <Minimize2 size={21} strokeWidth={2.4} />
                  : <Maximize2 size={21} strokeWidth={2.4} />}
              </button>
              <button
                className="note-editor-header-action"
                onClick={onClose}
                aria-label="关闭"
                type="button"
                disabled={saving}
              >
                <X size={24} strokeWidth={2.5} />
              </button>
            </div>
          </header>

          <div className="note-editor-sheet-body">
            <input
              className="note-editor-title-input"
              type="text"
              placeholder="标题"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={saving}
            />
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

          <div className="note-editor-toolbar">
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
            <button
              className="note-editor-submit"
              onClick={handleSubmit}
              disabled={saving}
              type="button"
            >
              {saving ? '保存中...' : '完成'}
            </button>
          </div>
        </div>
      </div>
    </MilkdownProvider>
  );
}

type MenuName = 'format' | 'insert' | 'table';

interface LinkSelection {
  from: number;
  to: number;
}

type HeadingFormatName = 'heading1' | 'heading2' | 'heading3';
type FormatName = 'paragraph' | HeadingFormatName | 'strong' | 'blockquote';
type ActiveFormats = Record<FormatName, boolean>;

const EMPTY_ACTIVE_FORMATS: ActiveFormats = {
  paragraph: false,
  heading1: false,
  heading2: false,
  heading3: false,
  strong: false,
  blockquote: false,
};

export function MobileMarkdownToolbar({ disabled }: {
  disabled: boolean;
}) {
  const [activeMenu, setActiveMenu] = useState<MenuName | null>(null);
  const [linkSelection, setLinkSelection] = useState<LinkSelection | null>(null);
  const [activeFormats, setActiveFormats] = useState<ActiveFormats>(EMPTY_ACTIVE_FORMATS);
  const [loading, getEditor] = useInstance();
  const toolsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!activeMenu) return;

    const closeMenuOnOutsidePointerDown = (event: PointerEvent) => {
      if (toolsRef.current?.contains(event.target as Node)) return;
      setActiveMenu(null);
    };

    document.addEventListener('pointerdown', closeMenuOnOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', closeMenuOnOutsidePointerDown);
  }, [activeMenu]);

  const refreshActiveFormats = useCallback(() => {
    if (loading) return;

    const formats = getEditor()?.action((ctx): ActiveFormats => {
      const { state } = ctx.get(editorViewCtx);
      const { $from, from, to, empty } = state.selection;
      const headingType = headingSchema.type(ctx);
      const paragraphType = paragraphSchema.type(ctx);
      const strongType = strongSchema.type(ctx);
      const blockquoteType = blockquoteSchema.type(ctx);
      const headingLevel = $from.parent.type === headingType ? Number($from.parent.attrs.level) : null;
      const marks = state.storedMarks ?? $from.marks();

      let inBlockquote = false;
      for (let depth = $from.depth; depth > 0; depth -= 1) {
        if ($from.node(depth).type === blockquoteType) {
          inBlockquote = true;
          break;
        }
      }

      return {
        paragraph: $from.parent.type === paragraphType && !inBlockquote,
        heading1: headingLevel === 1,
        heading2: headingLevel === 2,
        heading3: headingLevel === 3,
        strong: empty
          ? marks.some((mark) => mark.type === strongType)
          : state.doc.rangeHasMark(from, to, strongType),
        blockquote: inBlockquote,
      };
    });

    setActiveFormats(formats ?? EMPTY_ACTIVE_FORMATS);
  }, [getEditor, loading]);

  const runCommand = <T,>(command: { key: CmdKey<T> }, payload?: T) => {
    if (disabled || loading) return;
    getEditor()?.action(callCommand(command.key, payload));
    setActiveMenu(null);
  };

  const toggleBlockFormat = (format: HeadingFormatName, level: 1 | 2 | 3) => {
    if (activeFormats[format]) {
      runCommand(turnIntoTextCommand);
      return;
    }
    runCommand(wrapInHeadingCommand, level);
  };

  const toggleBlockquote = () => {
    if (disabled || loading) return;

    if (activeFormats.blockquote) {
      getEditor()?.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        lift(view.state, view.dispatch);
        view.focus();
      });
      setActiveMenu(null);
      return;
    }

    runCommand(wrapInBlockquoteCommand);
  };

  const toggleMenu = (menu: MenuName) => {
    if (activeMenu === menu) {
      setActiveMenu(null);
      return;
    }
    if (menu === 'format') refreshActiveFormats();
    setActiveMenu(menu);
  };

  const addLink = () => {
    if (disabled || loading) return;

    const selection = getEditor()?.action((ctx) => {
      const { from, to } = ctx.get(editorViewCtx).state.selection;
      return { from, to };
    });

    if (!selection) return;
    setActiveMenu(null);
    setLinkSelection(selection);
  };

  const insertLink = (rawHref: string) => {
    if (!linkSelection || disabled || loading) return;

    const href = normalizeLinkHref(rawHref);
    if (!href) return;

    getEditor()?.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const linkType = linkSchema.type(ctx);
      const { from, to } = linkSelection;
      const transaction = view.state.tr;

      if (from === to) {
        transaction.insertText(`${href} `, from);
        transaction.addMark(from, from + href.length, linkType.create({ href }));
        transaction.setSelection(TextSelection.create(transaction.doc, from + href.length + 1));
      } else {
        transaction.addMark(from, to, linkType.create({ href }));
        transaction.setSelection(TextSelection.create(transaction.doc, to));
      }

      transaction.setStoredMarks([]);

      view.dispatch(transaction);
      view.focus();
    });
    setLinkSelection(null);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>, action: () => void) => {
    event.preventDefault();
    action();
  };

  return (
    <div className="note-editor-toolbar-tools" ref={toolsRef}>
      <button
        className={`note-editor-tool-trigger${activeMenu === 'format' ? ' active' : ''}`}
        onPointerDown={(event) => handlePointerDown(event, () => toggleMenu('format'))}
        aria-label="格式"
        aria-expanded={activeMenu === 'format'}
        disabled={disabled || loading}
        type="button"
      >
        <span className="note-editor-aa">Aa</span>
        <span>格式</span>
      </button>
      <button
        className={`note-editor-tool-trigger${activeMenu === 'insert' ? ' active' : ''}`}
        onPointerDown={(event) => handlePointerDown(event, () => toggleMenu('insert'))}
        aria-label="插入"
        aria-expanded={activeMenu === 'insert'}
        disabled={disabled || loading}
        type="button"
      >
        <Plus size={17} strokeWidth={2.5} />
        <span>插入</span>
      </button>
      {activeMenu && (
        <div
          className={`note-editor-tool-menu is-${activeMenu}`}
          role="menu"
          aria-label={activeMenu === 'format' ? '格式选项' : activeMenu === 'table' ? '表格大小' : '插入选项'}
        >
          {activeMenu === 'format' ? (
            <>
              <ToolMenuButton
                label="正文"
                active={activeFormats.paragraph}
                icon={<span className="note-editor-format-glyph is-paragraph">¶</span>}
                onAction={() => runCommand(turnIntoTextCommand)}
              />
              <ToolMenuButton
                label="一级标题"
                active={activeFormats.heading1}
                icon={<span className="note-editor-format-glyph">H1</span>}
                onAction={() => toggleBlockFormat('heading1', 1)}
              />
              <ToolMenuButton
                label="二级标题"
                active={activeFormats.heading2}
                icon={<span className="note-editor-format-glyph">H2</span>}
                onAction={() => toggleBlockFormat('heading2', 2)}
              />
              <ToolMenuButton
                label="三级标题"
                active={activeFormats.heading3}
                icon={<span className="note-editor-format-glyph">H3</span>}
                onAction={() => toggleBlockFormat('heading3', 3)}
              />
              <ToolMenuButton
                label="粗体"
                active={activeFormats.strong}
                strong
                icon={<span className="note-editor-format-glyph">B</span>}
                onAction={() => runCommand(toggleStrongCommand)}
              />
              <ToolMenuButton label="引用" active={activeFormats.blockquote} icon={<Quote size={17} />} onAction={toggleBlockquote} />
            </>
          ) : activeMenu === 'table' ? (
            <MarkdownTableSizePicker
              onCancel={() => setActiveMenu('insert')}
              onSelect={(row, col) => runCommand(insertTableCommand, { row, col })}
            />
          ) : (
            <>
              <ToolMenuButton label="无序列表" icon={<List size={17} />} onAction={() => runCommand(wrapInBulletListCommand)} />
              <ToolMenuButton label="有序列表" icon={<ListOrdered size={17} />} onAction={() => runCommand(wrapInOrderedListCommand)} />
              <ToolMenuButton label="代码块" icon={<Code2 size={17} />} onAction={() => runCommand(createCodeBlockCommand)} />
              <ToolMenuButton label="表格" icon={<Table2 size={17} />} onAction={() => setActiveMenu('table')} />
              <ToolMenuButton label="分割线" onAction={() => runCommand(insertHrCommand)} />
              <ToolMenuButton label="链接" icon={<Link size={17} />} onAction={addLink} />
            </>
          )}
        </div>
      )}

      {linkSelection && (
        <LinkDialog
          onCancel={() => setLinkSelection(null)}
          onConfirm={insertLink}
        />
      )}
    </div>
  );
}

export function SourceMarkdownToolbar({
  disabled,
  textareaRef,
  value,
  onChange,
}: {
  disabled: boolean;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (markdown: string) => void;
}) {
  const [activeMenu, setActiveMenu] = useState<MenuName | null>(null);
  const [activeFormats, setActiveFormats] = useState<ActiveFormats>(EMPTY_ACTIVE_FORMATS);
  const toolsRef = useRef<HTMLDivElement>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);

  useLayoutEffect(() => {
    const pendingSelection = pendingSelectionRef.current;
    const textarea = textareaRef.current;
    if (!pendingSelection || !textarea) return;
    pendingSelectionRef.current = null;
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(pendingSelection.start, pendingSelection.end);
  }, [textareaRef, value]);

  useEffect(() => {
    if (!activeMenu) return;

    const closeMenuOnOutsidePointerDown = (event: PointerEvent) => {
      if (toolsRef.current?.contains(event.target as Node)) return;
      setActiveMenu(null);
    };

    document.addEventListener('pointerdown', closeMenuOnOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', closeMenuOnOutsidePointerDown);
  }, [activeMenu]);

  const applyEdit = (createEdit: (markdown: string, start: number, end: number) => MarkdownSourceEdit) => {
    if (disabled) return;
    const textarea = textareaRef.current;
    const markdown = textarea?.value ?? value;
    const start = textarea?.selectionStart ?? markdown.length;
    const end = textarea?.selectionEnd ?? start;
    const edit = createEdit(markdown, start, end);
    pendingSelectionRef.current = { start: edit.selectionStart, end: edit.selectionEnd };
    onChange(edit.value);
    setActiveMenu(null);
  };

  const applyBlockFormat = (format: Parameters<typeof applyMarkdownBlockFormat>[3]) => {
    applyEdit((markdown, start, end) => applyMarkdownBlockFormat(markdown, start, end, format));
  };

  const insertCodeBlock = () => {
    applyEdit((markdown, start, end) => {
      const selected = markdown.slice(start, end) || '代码';
      return insertMarkdownBlock(markdown, start, end, `\`\`\`\n${selected}\n\`\`\``, 4, selected.length);
    });
  };

  const insertTable = (row: number, col: number) => {
    applyEdit((markdown, start, end) => insertMarkdownBlock(
      markdown,
      start,
      end,
      createMarkdownTable(row, col),
    ));
  };

  const toggleMenu = (menu: MenuName) => {
    if (menu === 'format') {
      const textarea = textareaRef.current;
      const markdown = textarea?.value ?? value;
      const start = textarea?.selectionStart ?? markdown.length;
      const end = textarea?.selectionEnd ?? start;
      const lineStart = markdown.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const lineEndIndex = markdown.indexOf('\n', start);
      const line = markdown.slice(lineStart, lineEndIndex === -1 ? markdown.length : lineEndIndex);
      const headingLevel = line.match(/^\s*(#{1,6})[ \t]+/)?.[1].length ?? null;
      const selectedIsStrong = end > start
        && markdown.slice(Math.max(0, start - 2), start) === '**'
        && markdown.slice(end, end + 2) === '**';

      setActiveFormats({
        paragraph: headingLevel === null && !/^\s*>[ \t]?/.test(line),
        heading1: headingLevel === 1,
        heading2: headingLevel === 2,
        heading3: headingLevel === 3,
        strong: selectedIsStrong,
        blockquote: /^\s*>[ \t]?/.test(line),
      });
    }
    setActiveMenu((current) => current === menu ? null : menu);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>, action: () => void) => {
    event.preventDefault();
    action();
  };

  return (
    <div className="note-editor-toolbar-tools" ref={toolsRef}>
      <button
        className={`note-editor-tool-trigger${activeMenu === 'format' ? ' active' : ''}`}
        onPointerDown={(event) => handlePointerDown(event, () => toggleMenu('format'))}
        aria-label="格式"
        aria-expanded={activeMenu === 'format'}
        disabled={disabled}
        type="button"
      >
        <span className="note-editor-aa">Aa</span>
        <span>格式</span>
      </button>
      <button
        className={`note-editor-tool-trigger${activeMenu === 'insert' ? ' active' : ''}`}
        onPointerDown={(event) => handlePointerDown(event, () => toggleMenu('insert'))}
        aria-label="插入"
        aria-expanded={activeMenu === 'insert'}
        disabled={disabled}
        type="button"
      >
        <Plus size={17} strokeWidth={2.5} />
        <span>插入</span>
      </button>

      {activeMenu && (
        <div
          className={`note-editor-tool-menu is-${activeMenu}`}
          role="menu"
          aria-label={activeMenu === 'format' ? '格式选项' : activeMenu === 'table' ? '表格大小' : '插入选项'}
        >
          {activeMenu === 'format' ? (
            <>
              <ToolMenuButton label="正文" active={activeFormats.paragraph} icon={<span className="note-editor-format-glyph is-paragraph">¶</span>} onAction={() => applyBlockFormat('paragraph')} />
              <ToolMenuButton label="一级标题" active={activeFormats.heading1} icon={<span className="note-editor-format-glyph">H1</span>} onAction={() => applyBlockFormat('heading1')} />
              <ToolMenuButton label="二级标题" active={activeFormats.heading2} icon={<span className="note-editor-format-glyph">H2</span>} onAction={() => applyBlockFormat('heading2')} />
              <ToolMenuButton label="三级标题" active={activeFormats.heading3} icon={<span className="note-editor-format-glyph">H3</span>} onAction={() => applyBlockFormat('heading3')} />
              <ToolMenuButton
                label="粗体"
                active={activeFormats.strong}
                strong
                icon={<span className="note-editor-format-glyph">B</span>}
                onAction={() => applyEdit((markdown, start, end) => wrapMarkdownSelection(markdown, start, end, '**', '**', '粗体文字'))}
              />
              <ToolMenuButton label="引用" active={activeFormats.blockquote} icon={<Quote size={17} />} onAction={() => applyBlockFormat('blockquote')} />
            </>
          ) : activeMenu === 'table' ? (
            <MarkdownTableSizePicker
              onCancel={() => setActiveMenu('insert')}
              onSelect={insertTable}
            />
          ) : (
            <>
              <ToolMenuButton label="无序列表" icon={<List size={17} />} onAction={() => applyBlockFormat('bulletList')} />
              <ToolMenuButton label="有序列表" icon={<ListOrdered size={17} />} onAction={() => applyBlockFormat('orderedList')} />
              <ToolMenuButton label="代码块" icon={<Code2 size={17} />} onAction={insertCodeBlock} />
              <ToolMenuButton label="表格" icon={<Table2 size={17} />} onAction={() => setActiveMenu('table')} />
              <ToolMenuButton label="分割线" onAction={() => applyEdit((markdown, start, end) => insertMarkdownBlock(markdown, start, end, '---'))} />
              <ToolMenuButton
                label="链接"
                icon={<Link size={17} />}
                onAction={() => applyEdit((markdown, start, end) => wrapMarkdownSelection(markdown, start, end, '[', '](https://)', '链接文字'))}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function normalizeLinkHref(value: string): string {
  const href = value.trim();
  if (!href || /^(javascript|vbscript|data):/i.test(href)) return '';

  if (/^(https?:\/\/|mailto:|tel:|\/|#)/i.test(href)) return href;
  return `https://${href}`;
}

function LinkDialog({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: (href: string) => void;
}) {
  const [href, setHref] = useState('');
  const keyboardBackdrop = useKeyboardBackdrop();

  return createPortal(
    <div
      className={`note-editor-link-overlay${keyboardBackdrop.visible ? ' has-keyboard-backdrop' : ''}`}
      onPointerDown={onCancel}
      onFocusCapture={keyboardBackdrop.onFocusCapture}
      onBlurCapture={keyboardBackdrop.onBlurCapture}
    >
      <form
        className="note-editor-link-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="note-editor-link-title"
        onPointerDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          onConfirm(href);
        }}
      >
        <div className="note-editor-link-heading">
          <div>
            <h3 id="note-editor-link-title">插入链接</h3>
            <p>输入要添加到笔记中的链接地址</p>
          </div>
          <button className="note-editor-link-close" type="button" onClick={onCancel} aria-label="关闭">
            <X size={20} strokeWidth={2.4} />
          </button>
        </div>

        <input
          className="note-editor-link-input"
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          autoFocus
          placeholder="https://example.com"
          value={href}
          onChange={(event) => setHref(event.target.value)}
          aria-label="链接地址"
        />

        <div className="note-editor-link-actions">
          <button className="note-editor-link-cancel" type="button" onClick={onCancel}>取消</button>
          <button className="note-editor-link-confirm" type="submit" disabled={!normalizeLinkHref(href)}>确定</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function ToolMenuButton({
  label,
  icon,
  active = false,
  strong = false,
  onAction,
}: {
  label: string;
  icon?: React.ReactNode;
  active?: boolean;
  strong?: boolean;
  onAction: () => void;
}) {
  return (
    <button
      className={`note-editor-tool-menu-item${strong ? ' is-strong' : ''}${active ? ' active' : ''}`}
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onAction();
      }}
      role="menuitem"
      aria-label={label}
      aria-pressed={active}
      type="button"
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
