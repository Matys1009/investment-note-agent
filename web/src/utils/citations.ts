import { routes } from '../routes';
import type { ChatCitation, ChatCitationChunk } from '../api/chat';

const REFERENCE_DIGITS_PATTERN_SOURCE = String.raw`[0-9０-９]+`;
const REFERENCE_DASH_PATTERN_SOURCE = String.raw`[-‐‑‒–—−－]`;
const NOTE_REFERENCE_INNER_PATTERN_SOURCE = REFERENCE_DIGITS_PATTERN_SOURCE;
const CHUNK_REFERENCE_INNER_PATTERN_SOURCE = String.raw`${REFERENCE_DIGITS_PATTERN_SOURCE}\s*${REFERENCE_DASH_PATTERN_SOURCE}\s*${REFERENCE_DIGITS_PATTERN_SOURCE}`;
const NUMERIC_REFERENCE_INNER_PATTERN_SOURCE = String.raw`${REFERENCE_DIGITS_PATTERN_SOURCE}(?:\s*${REFERENCE_DASH_PATTERN_SOURCE}\s*${REFERENCE_DIGITS_PATTERN_SOURCE})?`;
const CHAT_REFERENCE_INNER_PATTERN_SOURCE = String.raw`[CＣｃ]\s*${REFERENCE_DIGITS_PATTERN_SOURCE}`;

function bracketedReferencePattern(innerPattern: string): string {
  return String.raw`(?:\[\s*${innerPattern}\s*\]|【\s*${innerPattern}\s*】|［\s*${innerPattern}\s*］)`;
}

export const NOTE_CITATION_LABEL_PATTERN_SOURCE = bracketedReferencePattern(NOTE_REFERENCE_INNER_PATTERN_SOURCE);
export const CHUNK_CITATION_LABEL_PATTERN_SOURCE = bracketedReferencePattern(CHUNK_REFERENCE_INNER_PATTERN_SOURCE);
export const NUMERIC_CITATION_LABEL_PATTERN_SOURCE = bracketedReferencePattern(NUMERIC_REFERENCE_INNER_PATTERN_SOURCE);
export const REFERENCE_LABEL_PATTERN_SOURCE = bracketedReferencePattern(
  String.raw`(?:${CHAT_REFERENCE_INNER_PATTERN_SOURCE}|${NUMERIC_REFERENCE_INNER_PATTERN_SOURCE})`,
);

const CITATION_LABEL_PATTERN = new RegExp(`^${NUMERIC_CITATION_LABEL_PATTERN_SOURCE}$`, 'i');
const TRAILING_CITATION_LABELS_PATTERN = new RegExp(
  String.raw`(?:\s*${NUMERIC_CITATION_LABEL_PATTERN_SOURCE})+([。！？!?；;，,、：:]*)\s*$`,
  'i',
);
const CITATION_LABEL_GLOBAL_PATTERN = new RegExp(NUMERIC_CITATION_LABEL_PATTERN_SOURCE, 'gi');
const REFERENCE_LABEL_WITH_LEADING_SPACE_GLOBAL_PATTERN = new RegExp(
  `[ \\t]*${REFERENCE_LABEL_PATTERN_SOURCE}`,
  'gi',
);

export function isCitationLabel(value: string): boolean {
  return CITATION_LABEL_PATTERN.test(value);
}

export function extractTrailingCitationLabels(value: string): { text: string; labels: string[] } {
  const match = value.match(TRAILING_CITATION_LABELS_PATTERN);

  if (!match || match.index === undefined) {
    return { text: value, labels: [] };
  }

  const suffix = value.slice(match.index);
  const labels = (suffix.match(CITATION_LABEL_GLOBAL_PATTERN) ?? []).map(normalizeCitationLabel);
  const trailingPunctuation = match[1] ?? '';

  return {
    text: `${value.slice(0, match.index).replace(/\s+$/, '')}${trailingPunctuation}`,
    labels,
  };
}

export function normalizeCitationLabel(value: string): string {
  const trimmed = value.trim();
  const hasKnownBrackets = (
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
    || (trimmed.startsWith('【') && trimmed.endsWith('】'))
    || (trimmed.startsWith('［') && trimmed.endsWith('］'))
  );
  const inner = (hasKnownBrackets ? trimmed.slice(1, -1) : trimmed)
    .replace(/[０-９]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0xfee0))
    .replace(/[Ｃｃ]/g, 'C')
    .replace(/[‐‑‒–—−－]/g, '-')
    .replace(/\s+/g, '')
    .toUpperCase();
  return `[${inner}]`;
}

export function stripReferenceLabels(content: string): string {
  return content.replace(REFERENCE_LABEL_WITH_LEADING_SPACE_GLOBAL_PATTERN, '');
}

export interface CitationTarget {
  citation: ChatCitation;
  chunk?: ChatCitationChunk;
}

export function findCitationTarget(citations: ChatCitation[], label: string): CitationTarget | undefined {
  const normalizedLabel = normalizeCitationLabel(label);
  for (const citation of citations) {
    if (normalizeCitationLabel(citation.label) === normalizedLabel) {
      return { citation };
    }

    const chunk = citation.chunks.find((item) => normalizeCitationLabel(item.label) === normalizedLabel);
    if (chunk) {
      return { citation, chunk };
    }
  }

  return undefined;
}

export function buildRecallLink(noteId: string, label: string): string {
  const path = routes.noteDetail(noteId);
  const params = new URLSearchParams({ from: 'chat', recall: '1', label });
  return `${path}?${params.toString()}`;
}

export function buildNoteCitationLink(noteId: string, chunk?: Pick<ChatCitationChunk, 'anchorId' | 'chunkIndex'>): string {
  const path = routes.noteDetail(noteId);
  const params = new URLSearchParams({ from: 'chat' });

  if (chunk?.anchorId) {
    params.set('chunkAnchor', chunk.anchorId);
  } else if (chunk?.chunkIndex !== undefined) {
    params.set('chunk', String(chunk.chunkIndex));
  }

  const search = params.toString();
  return `${path}${search ? `?${search}` : ''}`;
}
