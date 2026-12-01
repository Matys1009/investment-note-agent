import React, { type ComponentPropsWithoutRef, type KeyboardEvent, type ReactNode, useRef } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  buildNoteCitationLink,
  buildRecallLink,
  CHUNK_CITATION_LABEL_PATTERN_SOURCE,
  findCitationTarget,
  normalizeCitationLabel,
  NOTE_CITATION_LABEL_PATTERN_SOURCE,
  REFERENCE_LABEL_PATTERN_SOURCE,
} from '../utils/citations';
import type { ChatArchiveReference, ChatCitation, ChatCitationChunk } from '../api/chat';
import { markReturnToChat } from '../utils/chunk-jump';

interface MarkdownProps {
  source: string;
  citations?: ChatCitation[];
  onCitationClick?: (citation: ChatCitation, chunk?: ChatCitationChunk) => void;
  onCitationGroupClick?: (citations: ChatCitation[]) => void;
  archiveReferences?: ChatArchiveReference[];
  onArchiveReferenceClick?: (reference: ChatArchiveReference) => void;
  onArchiveReferenceGroupClick?: (references: ChatArchiveReference[]) => void;
  className?: string;
}

interface CitationRenderTarget {
  citation: ChatCitation;
  chunk?: ChatCitationChunk;
  label: string;
}

interface TableDragState {
  pointerId: number;
  startX: number;
  startScrollLeft: number;
  dragged: boolean;
}

function DraggableMarkdownTable({ children, ...props }: ComponentPropsWithoutRef<'table'>) {
  const dragStateRef = useRef<TableDragState | null>(null);
  const suppressClickRef = useRef(false);

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>, suppressClick: boolean) => {
    const dragState = dragStateRef.current;
    if (!dragState || dragState.pointerId !== event.pointerId) return;

    dragStateRef.current = null;
    event.currentTarget.classList.remove('is-dragging');
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (dragState.dragged && suppressClick) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
  };

  return (
    <div
      className="markdown-table-wrapper"
      role="region"
      aria-label="表格，可横向拖动查看"
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0 || event.pointerType !== 'mouse') return;
        if (event.currentTarget.scrollWidth <= event.currentTarget.clientWidth) return;

        suppressClickRef.current = false;
        dragStateRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startScrollLeft: event.currentTarget.scrollLeft,
          dragged: false,
        };
        event.currentTarget.classList.add('is-dragging');
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        const dragState = dragStateRef.current;
        if (!dragState || dragState.pointerId !== event.pointerId) return;

        const distance = event.clientX - dragState.startX;
        if (!dragState.dragged && Math.abs(distance) < 4) return;

        dragState.dragged = true;
        event.preventDefault();
        event.currentTarget.scrollLeft = dragState.startScrollLeft - distance;
      }}
      onPointerUp={(event) => finishDrag(event, true)}
      onPointerCancel={(event) => finishDrag(event, false)}
      onClickCapture={(event) => {
        if (!suppressClickRef.current) return;
        suppressClickRef.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <table {...props}>{children}</table>
    </div>
  );
}

const components = (
  citations?: ChatCitation[],
  onCitationClick?: (citation: ChatCitation, chunk?: ChatCitationChunk) => void,
  onCitationGroupClick?: (citations: ChatCitation[]) => void,
  archiveReferences?: ChatArchiveReference[],
  onArchiveReferenceClick?: (reference: ChatArchiveReference) => void,
  onArchiveReferenceGroupClick?: (references: ChatArchiveReference[]) => void,
): Components => ({
  h1({ children, ...props }) {
    const cited = buildInlineCitation(children, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick);
    return <h1 {...props}>{cited ?? children}</h1>;
  },
  h2({ children, ...props }) {
    const cited = buildInlineCitation(children, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick);
    return <h2 {...props}>{cited ?? children}</h2>;
  },
  h3({ children, ...props }) {
    const cited = buildInlineCitation(children, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick);
    return <h3 {...props}>{cited ?? children}</h3>;
  },
  h4({ children, ...props }) {
    const cited = buildInlineCitation(children, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick);
    return <h4 {...props}>{cited ?? children}</h4>;
  },
  h5({ children, ...props }) {
    const cited = buildInlineCitation(children, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick);
    return <h5 {...props}>{cited ?? children}</h5>;
  },
  h6({ children, ...props }) {
    const cited = buildInlineCitation(children, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick);
    return <h6 {...props}>{cited ?? children}</h6>;
  },
  p({ children, ...props }) {
    const cited = buildInlineCitation(children, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick);
    return <p {...props}>{cited ?? children}</p>;
  },
  li({ children, ...props }) {
    const cited = buildInlineCitation(children, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick);
    return <li {...props}>{cited ?? children}</li>;
  },
  a({ href, children, ...props }) {
    return renderMarkdownLink(href, children, props, citations, onCitationClick);
  },
  table({ children, ...props }) {
    return <DraggableMarkdownTable {...props}>{children}</DraggableMarkdownTable>;
  },
  th({ children, ...props }) {
    const cited = buildInlineCitation(children, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick);
    return <th {...props}>{cited ?? children}</th>;
  },
  td({ children, ...props }) {
    const cited = buildInlineCitation(children, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick);
    return <td {...props}>{cited ?? children}</td>;
  },
});

const inlineComponents = (
  citations?: ChatCitation[],
  onCitationClick?: (citation: ChatCitation, chunk?: ChatCitationChunk) => void,
  onCitationGroupClick?: (citations: ChatCitation[]) => void,
  archiveReferences?: ChatArchiveReference[],
  onArchiveReferenceClick?: (reference: ChatArchiveReference) => void,
  onArchiveReferenceGroupClick?: (references: ChatArchiveReference[]) => void,
): Components => ({
  p({ children }) {
    const cited = buildInlineCitation(children, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick);
    return <>{cited ?? children}</>;
  },
  a({ href, children, ...props }) {
    return renderMarkdownLink(href, children, props, citations, onCitationClick);
  },
});

export function Markdown({ source, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick, className }: MarkdownProps) {
  return (
    <div className={["markdown-body", className].filter(Boolean).join(' ')}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components(citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick)}>
        {preprocessMarkdown(source, citations, onCitationClick)}
      </ReactMarkdown>
    </div>
  );
}

export function MarkdownInline({ source, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick }: MarkdownProps) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={inlineComponents(citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick)}
      disallowedElements={[
        'div',
        'ul',
        'ol',
        'li',
        'table',
        'thead',
        'tbody',
        'tr',
        'th',
        'td',
        'blockquote',
        'pre',
        'h1',
        'h2',
        'h3',
        'h4',
        'h5',
        'h6',
      ]}
      unwrapDisallowed
    >
      {preprocessMarkdown(source, citations, onCitationClick)}
    </ReactMarkdown>
  );
}

function renderMarkdownLink(
  href: string | undefined,
  children: ReactNode,
  props: React.AnchorHTMLAttributes<HTMLAnchorElement>,
  citations?: ChatCitation[],
  onCitationClick?: (citation: ChatCitation, chunk?: ChatCitationChunk) => void,
) {
  const safeHref = getSafeHref(href);

  if (!safeHref) {
    return <span>{children}</span>;
  }

  if (safeHref.startsWith('/') && !safeHref.startsWith('//')) {
    const isChatCitationLink = isFromChatHref(safeHref);
    const cleanHref = isChatCitationLink ? stripFromChatParam(safeHref) : safeHref;
    const recallLabel = isRecallHref(safeHref) ? getRecallLabel(safeHref) : undefined;
    const target = recallLabel && citations ? findCitationTarget(citations, recallLabel) : undefined;
    return (
      <a
        href={cleanHref}
        onClick={(event) => {
          if (isChatCitationLink) {
            markReturnToChat();
          }
          if (target && onCitationClick) {
            event.preventDefault();
            onCitationClick(target.citation, target.chunk);
          }
        }}
        {...props}
      >
        {children}
      </a>
    );
  }

  return (
    <a href={safeHref} target="_blank" rel="noopener noreferrer" {...props}>
      {children}
    </a>
  );
}

function preprocessMarkdown(source: string, citations?: ChatCitation[], onCitationClick?: (citation: ChatCitation, chunk?: ChatCitationChunk) => void): string {
  let result = source
    .split('\n')
    .map((line) => {
      if (isMarkdownTableRow(line)) {
        return line.replace(/<br\s*\/?\s*>/gi, '');
      }
      return line.replace(/<br\s*\/?\s*>/gi, '  \n');
    })
    .join('\n');
  if (!citations || citations.length === 0) {
    return result;
  }

  result = result.replace(
    new RegExp(`(${NOTE_CITATION_LABEL_PATTERN_SOURCE})\\s*《([^》]+)》`, 'gi'),
    (match, label: string, title: string) => {
      const normalizedLabel = normalizeCitationLabel(label);
      const target = findCitationTarget(citations, normalizedLabel);
      if (!target) return match;
      if (onCitationClick) {
        return `[${label}《${title}》](${buildRecallLink(target.citation.noteId, normalizedLabel)})`;
      }
      return `[${label}《${title}》](${buildNoteCitationLink(target.citation.noteId, target.chunk)})`;
    },
  );

  result = result.replace(
    new RegExp(`(引用片段：[^\\n]*?)(${CHUNK_CITATION_LABEL_PATTERN_SOURCE})`, 'gi'),
    (match, prefix: string, label: string) => {
      const normalizedLabel = normalizeCitationLabel(label);
      const target = findCitationTarget(citations, normalizedLabel);
      if (!target) return match;
      if (onCitationClick) {
        return `${prefix}[${label}](${buildRecallLink(target.citation.noteId, normalizedLabel)})`;
      }
      return `${prefix}[${label}](${buildNoteCitationLink(target.citation.noteId, target.chunk)})`;
    },
  );

  return result;
}

function isMarkdownTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('|') && trimmed.endsWith('|');
}

function buildInlineCitation(
  children: ReactNode,
  citations?: ChatCitation[],
  onCitationClick?: (citation: ChatCitation, chunk?: ChatCitationChunk) => void,
  onCitationGroupClick?: (citations: ChatCitation[]) => void,
  archiveReferences?: ChatArchiveReference[],
  onArchiveReferenceClick?: (reference: ChatArchiveReference) => void,
  onArchiveReferenceGroupClick?: (references: ChatArchiveReference[]) => void,
): ReactNode | undefined {
  if ((!citations || citations.length === 0) && (!archiveReferences || archiveReferences.length === 0)) return undefined;

  const rendered = renderInlineCitationLabels(
    children,
    citations ?? [],
    onCitationClick,
    onCitationGroupClick,
    archiveReferences ?? [],
    onArchiveReferenceClick,
    onArchiveReferenceGroupClick,
  );
  return rendered.changed ? rendered.children : undefined;
}

function renderInlineCitationLabels(
  children: ReactNode,
  citations: ChatCitation[],
  onCitationClick?: (citation: ChatCitation, chunk?: ChatCitationChunk) => void,
  onCitationGroupClick?: (citations: ChatCitation[]) => void,
  archiveReferences: ChatArchiveReference[] = [],
  onArchiveReferenceClick?: (reference: ChatArchiveReference) => void,
  onArchiveReferenceGroupClick?: (references: ChatArchiveReference[]) => void,
  seenNotes = new Set<string>(),
  seenTopics = new Set<string>(),
): { children: ReactNode; changed: boolean } {
  let changed = false;
  const rendered = React.Children.toArray(children).flatMap((child) => {
    if (typeof child === 'string') {
      const parts = renderCitationText(
        child,
        citations,
        onCitationClick,
        onCitationGroupClick,
        archiveReferences,
        onArchiveReferenceClick,
        onArchiveReferenceGroupClick,
        seenNotes,
        seenTopics,
      );
      if (parts.changed) changed = true;
      return parts.children;
    }

    if (React.isValidElement<{ children?: ReactNode }>(child) && child.type === 'code') {
      const codeText = typeof child.props.children === 'string' ? child.props.children : undefined;
      if (!codeText || !isInlineCodeCitationText(codeText)) return child;
      const parts = renderCitationText(
        codeText,
        citations,
        onCitationClick,
        onCitationGroupClick,
        archiveReferences,
        onArchiveReferenceClick,
        onArchiveReferenceGroupClick,
        seenNotes,
        seenTopics,
      );
      if (!parts.changed) return child;
      changed = true;
      return parts.children;
    }

    if (React.isValidElement<{ children?: ReactNode }>(child) && canStripCitationLabelsFromElement(child)) {
      const nested = renderInlineCitationLabels(
        child.props.children,
        citations,
        onCitationClick,
        onCitationGroupClick,
        archiveReferences,
        onArchiveReferenceClick,
        onArchiveReferenceGroupClick,
        seenNotes,
        seenTopics,
      );
      if (!nested.changed) return child;
      changed = true;
      return React.cloneElement(child, undefined, nested.children);
    }

    return child;
  });

  return { children: rendered, changed };
}

function renderCitationText(
  text: string,
  citations: ChatCitation[],
  onCitationClick?: (citation: ChatCitation, chunk?: ChatCitationChunk) => void,
  onCitationGroupClick?: (citations: ChatCitation[]) => void,
  archiveReferences: ChatArchiveReference[] = [],
  onArchiveReferenceClick?: (reference: ChatArchiveReference) => void,
  onArchiveReferenceGroupClick?: (references: ChatArchiveReference[]) => void,
  seenNotes = new Set<string>(),
  seenTopics = new Set<string>(),
): { children: ReactNode[]; changed: boolean } {
  const groupPattern = new RegExp(`${REFERENCE_LABEL_PATTERN_SOURCE}(?:\\s*${REFERENCE_LABEL_PATTERN_SOURCE})*`, 'gi');
  const children: ReactNode[] = [];
  let lastIndex = 0;
  let changed = false;

  for (const match of text.matchAll(groupPattern)) {
    const rawGroup = match[0];
    const index = match.index ?? 0;
    const labelPattern = new RegExp(REFERENCE_LABEL_PATTERN_SOURCE, 'gi');
    const labels = [...rawGroup.matchAll(labelPattern)].map((labelMatch) => ({
      rawLabel: labelMatch[0],
      index: labelMatch.index ?? 0,
      label: normalizeCitationLabel(labelMatch[0]),
    }));
    const groupedCitationTargets = labels
      .map(({ label }) => {
        const target = findCitationTarget(citations, label);
        return target ? { ...target, label } : undefined;
      })
      .filter((target): target is CitationRenderTarget => Boolean(target))
      .filter((target, targetIndex, list) => (
        list.findIndex((item) => citationTargetKey(item) === citationTargetKey(target)) === targetIndex
      ));
    const groupedCitations = composeCitationGroup(groupedCitationTargets);
    const groupedArchiveReferences = labels
      .map(({ label }) => archiveReferences.find((reference) => reference.label.toUpperCase() === label.toUpperCase()))
      .filter((reference): reference is ChatArchiveReference => Boolean(reference))
      .filter((reference, referenceIndex, list) => list.findIndex((item) => item.topicId === reference.topicId) === referenceIndex);
    const shouldGroupNotes = Boolean(onCitationGroupClick && groupedCitations.length > 1);
    const shouldGroupArchives = Boolean(onArchiveReferenceGroupClick && groupedArchiveReferences.length > 1);
    const hasKnownReference = labels.some(({ label }) => (
      Boolean(findCitationTarget(citations, label))
      || archiveReferences.some((reference) => reference.label.toUpperCase() === label.toUpperCase())
    ));

    if (!hasKnownReference) continue;

    if (index > lastIndex) children.push(text.slice(lastIndex, index));
    let groupCursor = 0;
    let renderedNoteGroup = false;
    let renderedArchiveGroup = false;
    for (const item of labels) {
      if (item.index > groupCursor) children.push(rawGroup.slice(groupCursor, item.index));
      const archiveReference = archiveReferences.find((reference) => reference.label.toUpperCase() === item.label.toUpperCase());
      const target = findCitationTarget(citations, item.label);

      if (archiveReference && shouldGroupArchives && onArchiveReferenceGroupClick) {
        if (!renderedArchiveGroup) {
          children.push(
            <ArchiveReferenceGroupBadge
              key={`archive-reference-group-${index}`}
              references={groupedArchiveReferences}
              onClick={onArchiveReferenceGroupClick}
            />,
          );
          renderedArchiveGroup = true;
        }
        groupedArchiveReferences.forEach((reference) => seenTopics.add(reference.topicId));
      } else if (archiveReference && !seenTopics.has(archiveReference.topicId)) {
        children.push(
          <ArchiveReferenceBadge
            key={`${archiveReference.topicId}-${item.rawLabel}-${index + item.index}`}
            reference={archiveReference}
            onClick={onArchiveReferenceClick}
          />,
        );
        seenTopics.add(archiveReference.topicId);
      } else if (target && shouldGroupNotes && onCitationGroupClick) {
        if (!renderedNoteGroup) {
          children.push(
            <CitationGroupBadge
              key={`citation-group-${index}`}
              citations={groupedCitations}
              onClick={onCitationGroupClick}
            />,
          );
          renderedNoteGroup = true;
        }
        groupedCitations.forEach((citation) => seenNotes.add(citation.noteId));
      } else if (target && !seenNotes.has(target.citation.noteId)) {
        children.push(
          <CitationBadge
            key={`${target.citation.noteId}-${target.chunk?.anchorId ?? target.chunk?.chunkIndex ?? item.rawLabel}-${index + item.index}`}
            target={{ ...target, label: item.label }}
            onCitationClick={onCitationClick}
          />,
        );
        seenNotes.add(target.citation.noteId);
      } else if (!target && !archiveReference) {
        children.push(item.rawLabel);
      }
      groupCursor = item.index + item.rawLabel.length;
    }
    if (groupCursor < rawGroup.length) children.push(rawGroup.slice(groupCursor));
    lastIndex = index + rawGroup.length;
    changed = true;
  }

  if (!changed) return { children: [text], changed: false };
  if (lastIndex < text.length) children.push(text.slice(lastIndex));

  return { children, changed: true };
}

function ArchiveReferenceGroupBadge({
  references,
  onClick,
}: {
  references: ChatArchiveReference[];
  onClick: (references: ChatArchiveReference[]) => void;
}) {
  const sessionCount = new Set(references.map((reference) => reference.sessionId)).size;
  const title = `查看 ${sessionCount} 个历史会话引用`;

  return (
    <span
      className="markdown-citation-icon markdown-chat-citation-icon markdown-chat-citation-group-icon"
      role="button"
      tabIndex={0}
      title={title}
      aria-label={title}
      onClick={(event) => {
        event.stopPropagation();
        onClick(references);
      }}
      onKeyDown={(event) => handleCitationKeyDown(event, () => onClick(references))}
    >
      <span className="fluent--chat-48-regular" aria-hidden="true" />
    </span>
  );
}

function CitationGroupBadge({
  citations,
  onClick,
}: {
  citations: ChatCitation[];
  onClick: (citations: ChatCitation[]) => void;
}) {
  const title = `查看 ${citations.length} 篇笔记引用`;

  return (
    <span
      className="markdown-citation-icon markdown-citation-group-icon"
      role="button"
      tabIndex={0}
      title={title}
      aria-label={title}
      onClick={(event) => {
        event.stopPropagation();
        onClick(citations);
      }}
      onKeyDown={(event) => handleCitationKeyDown(event, () => onClick(citations))}
    >
      <span className="mdi--book-open-page-variant-outline" aria-hidden="true" />
    </span>
  );
}

function isInlineCodeCitationText(value: string): boolean {
  return new RegExp(`^(?:${REFERENCE_LABEL_PATTERN_SOURCE}\\s*)+$`, 'i').test(value);
}

function canStripCitationLabelsFromElement(element: React.ReactElement): boolean {
  const props = element.props as { href?: unknown };
  return element.type !== 'code' && element.type !== 'a' && !props.href;
}

function CitationBadge({
  target,
  onCitationClick,
}: {
  target: CitationRenderTarget;
  onCitationClick?: (citation: ChatCitation, chunk?: ChatCitationChunk) => void;
}) {
  const title = `查看引用：${target.citation.title}`;
  const icon = <span className="mdi--book-open-page-variant-outline" aria-hidden="true" />;

  if (onCitationClick) {
    return (
      <span
        className="markdown-citation-icon"
        role="button"
        tabIndex={0}
        title={title}
        aria-label={title}
        onClick={(event) => {
          event.stopPropagation();
          onCitationClick(target.citation, target.chunk);
        }}
        onKeyDown={(event) => handleCitationKeyDown(event, () => onCitationClick(target.citation, target.chunk))}
      >
        {icon}
      </span>
    );
  }

  return (
    <a className="markdown-citation-icon" href={buildNoteCitationLink(target.citation.noteId, target.chunk)} title={title} aria-label={title}>
      {icon}
    </a>
  );
}

function ArchiveReferenceBadge({
  reference,
  onClick,
}: {
  reference: ChatArchiveReference;
  onClick?: (reference: ChatArchiveReference) => void;
}) {
  const title = `查看历史会话引用：${reference.topicTitle}`;

  return (
    <span
      className="markdown-citation-icon markdown-chat-citation-icon"
      role="button"
      tabIndex={0}
      title={title}
      aria-label={title}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.(reference);
      }}
      onKeyDown={(event) => handleCitationKeyDown(event, () => onClick?.(reference))}
    >
      <span className="fluent--chat-48-regular" aria-hidden="true" />
    </span>
  );
}

function citationTargetKey(target: CitationRenderTarget): string {
  return `${target.citation.noteId}:${target.chunk?.anchorId ?? target.chunk?.chunkIndex ?? 'note'}`;
}

function composeCitationGroup(targets: CitationRenderTarget[]): ChatCitation[] {
  const grouped = new Map<string, {
    citation: ChatCitation;
    chunks: ChatCitationChunk[];
    wholeNote: boolean;
  }>();

  for (const target of targets) {
    const existing = grouped.get(target.citation.noteId);
    if (!existing) {
      grouped.set(target.citation.noteId, {
        citation: target.citation,
        chunks: target.chunk ? [target.chunk] : [],
        wholeNote: !target.chunk,
      });
      continue;
    }

    if (!target.chunk) {
      existing.wholeNote = true;
      existing.chunks = [];
      continue;
    }
    if (existing.wholeNote || existing.chunks.some((chunk) => (
      (chunk.anchorId && chunk.anchorId === target.chunk?.anchorId)
      || (chunk.chunkIndex !== undefined && chunk.chunkIndex === target.chunk?.chunkIndex)
    ))) continue;
    existing.chunks.push(target.chunk);
  }

  return [...grouped.values()].map(({ citation, chunks, wholeNote }) => ({
    ...citation,
    chunks: wholeNote ? [] : chunks,
  }));
}

function handleCitationKeyDown(event: KeyboardEvent<HTMLElement>, action: () => void) {
  if (event.key !== 'Enter' && event.key !== ' ') return;

  event.preventDefault();
  action();
}

function isRecallHref(href: string): boolean {
  try {
    return new URL(href, 'http://localhost').searchParams.get('recall') === '1';
  } catch {
    return false;
  }
}

function getRecallLabel(href: string): string | undefined {
  try {
    return new URL(href, 'http://localhost').searchParams.get('label') ?? undefined;
  } catch {
    return undefined;
  }
}

function isFromChatHref(href: string): boolean {
  try {
    return new URL(href, 'http://localhost').searchParams.get('from') === 'chat';
  } catch {
    return false;
  }
}

function stripFromChatParam(href: string): string {
  try {
    const url = new URL(href, 'http://localhost');
    url.searchParams.delete('from');
    const search = url.searchParams.toString();
    return `${url.pathname}${search ? `?${search}` : ''}`;
  } catch {
    return href;
  }
}

function getSafeHref(href?: string): string | undefined {
  if (!href) return undefined;

  const trimmed = href.trim();
  if (/^(javascript|vbscript|data):/i.test(trimmed)) return undefined;

  return trimmed;
}
