import { stripReferenceLabels } from './citations';
import { markdownToPlainText } from './note-preview';

export function buildChatHistoryPreview(content: unknown): string {
  return markdownToPlainText(stripReferenceLabels(String(content ?? '')));
}
