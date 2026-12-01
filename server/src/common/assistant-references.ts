const ASSISTANT_REFERENCE_LABEL_PATTERN = /[ \t]*(?:\[\s*(?:[0-9０-９]+(?:\s*[-‐‑‒–—−－]\s*[0-9０-９]+)?|[CＣｃ]\s*[0-9０-９]+)\s*\]|【\s*(?:[0-9０-９]+(?:\s*[-‐‑‒–—−－]\s*[0-9０-９]+)?|[CＣｃ]\s*[0-9０-９]+)\s*】|［\s*(?:[0-9０-９]+(?:\s*[-‐‑‒–—−－]\s*[0-9０-９]+)?|[CＣｃ]\s*[0-9０-９]+)\s*］)/gi;

/**
 * Removes display-only note and chat-archive reference labels from an
 * assistant answer while leaving the original persisted chat message intact.
 */
export function stripAssistantReferenceLabels(content: string): string {
  return content.replace(ASSISTANT_REFERENCE_LABEL_PATTERN, '');
}
