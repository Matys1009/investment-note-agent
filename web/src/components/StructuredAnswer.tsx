import type { ChatArchiveReference, ChatCitation, ChatCitationChunk } from '../api/chat';
import { Markdown } from './Markdown';

interface StructuredAnswerProps {
  source: string;
  citations?: ChatCitation[];
  onCitationClick?: (citation: ChatCitation, chunk?: ChatCitationChunk) => void;
  onCitationGroupClick?: (citations: ChatCitation[]) => void;
  archiveReferences?: ChatArchiveReference[];
  onArchiveReferenceClick?: (reference: ChatArchiveReference) => void;
  onArchiveReferenceGroupClick?: (references: ChatArchiveReference[]) => void;
  streaming?: boolean;
}

export function StructuredAnswer({ source, citations, onCitationClick, onCitationGroupClick, archiveReferences, onArchiveReferenceClick, onArchiveReferenceGroupClick, streaming = false }: StructuredAnswerProps) {
  return (
    <Markdown
      className={`assistant-answer-markdown${streaming ? ' is-streaming' : ''}`}
      source={source}
      citations={citations}
      onCitationClick={onCitationClick}
      onCitationGroupClick={onCitationGroupClick}
      archiveReferences={archiveReferences}
      onArchiveReferenceClick={onArchiveReferenceClick}
      onArchiveReferenceGroupClick={onArchiveReferenceGroupClick}
    />
  );
}
