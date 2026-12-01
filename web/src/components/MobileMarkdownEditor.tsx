import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import {
  defaultValueCtx,
  Editor,
  editorViewCtx,
  editorViewOptionsCtx,
  remarkStringifyOptionsCtx,
  rootCtx,
} from '@milkdown/core';
import { listener, listenerCtx } from '@milkdown/plugin-listener';
import { commonmark, linkSchema, paragraphSchema } from '@milkdown/preset-commonmark';
import { gfm } from '@milkdown/preset-gfm';
import { Plugin, PluginKey } from '@milkdown/prose/state';
import { Milkdown, useEditor } from '@milkdown/react';
import { $prose, $useKeymap, getMarkdown, replaceAll } from '@milkdown/utils';
import { createDoubleEnterExitCodeBlockCommand } from '../utils/code-block-exit';

interface MobileMarkdownEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

export interface MobileMarkdownEditorHandle {
  getMarkdown: () => string;
  setMarkdown: (markdown: string) => void;
}

function normalizeSerializedMarkdown(markdown: string): string {
  return markdown.replace(
    /^(\s*(?:(?:[-+*]|\d+\.)|#{1,6}|>)[ \t]+)<br\s*\/?>(?:[ \t]*)$/gm,
    '$1',
  );
}

const clearDeletedLinkMarkPlugin = $prose((ctx) => {
  const linkType = linkSchema.type(ctx);

  return new Plugin({
    key: new PluginKey('CLEAR_DELETED_LINK_MARK'),
    appendTransaction: (_transactions, oldState, newState) => {
      if (oldState.doc.content.size <= newState.doc.content.size || !newState.selection.empty) {
        return null;
      }

      const { $from } = newState.selection;
      const activeMarks = newState.storedMarks ?? $from.marks();
      if (!activeMarks.some((mark) => mark.type === linkType)) return null;

      const hasLinkBefore = $from.nodeBefore?.marks.some((mark) => mark.type === linkType) ?? false;
      const hasLinkAfter = $from.nodeAfter?.marks.some((mark) => mark.type === linkType) ?? false;
      if (hasLinkBefore || hasLinkAfter) return null;

      return newState.tr.removeStoredMark(linkType);
    },
  });
});

const exitCodeBlockOnDoubleEnterKeymap = $useKeymap('exitCodeBlockOnDoubleEnter', {
  ExitCodeBlockOnDoubleEnter: {
    shortcuts: 'Enter',
    priority: 100,
    command: (ctx) => createDoubleEnterExitCodeBlockCommand(paragraphSchema.type(ctx)),
  },
});

export const MobileMarkdownEditor = forwardRef<MobileMarkdownEditorHandle, MobileMarkdownEditorProps>(function MobileMarkdownEditor({
  value,
  onChange,
  disabled = false,
  placeholder = '写下你的投资想法...',
}, ref) {
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const { loading, get } = useEditor(
    (root) =>
      Editor.make()
        .config((ctx) => {
          ctx.set(rootCtx, root);
          ctx.set(defaultValueCtx, value);
          ctx.update(remarkStringifyOptionsCtx, (options) => ({
            ...options,
            bullet: '-' as const,
            rule: '-' as const,
          }));
          ctx.set(editorViewOptionsCtx, {
            attributes: {
              'aria-label': '笔记正文',
              'aria-multiline': 'true',
              'data-placeholder': placeholder,
            },
          });
          ctx.get(listenerCtx).markdownUpdated((_ctx, markdown) => {
            onChangeRef.current(normalizeSerializedMarkdown(markdown));
          });
        })
        .use(commonmark)
        .use(gfm)
        .use(exitCodeBlockOnDoubleEnterKeymap)
        .use(clearDeletedLinkMarkPlugin)
        .use(listener),
    [],
  );

  useEffect(() => {
    if (loading) return;
    get()?.action((ctx) => {
      if (!ctx.isInjected(editorViewCtx)) return;
      ctx.get(editorViewCtx).setProps({ editable: () => !disabled });
    });
  }, [disabled, get, loading]);

  useImperativeHandle(ref, () => ({
    getMarkdown: () => get()?.action((ctx) => (
      ctx.isInjected(editorViewCtx) ? normalizeSerializedMarkdown(getMarkdown()(ctx)) : value
    )) ?? value,
    setMarkdown: (markdown: string) => {
      get()?.action((ctx) => {
        if (!ctx.isInjected(editorViewCtx)) return;
        replaceAll(markdown, true)(ctx);
      });
    },
  }), [get, value]);

  return (
    <div
      className={`mobile-markdown-editor${disabled ? ' is-disabled' : ''}`}
      aria-disabled={disabled}
      style={{ '--mobile-editor-placeholder': `"${placeholder}"` } as React.CSSProperties}
    >
      <Milkdown />
    </div>
  );
});
