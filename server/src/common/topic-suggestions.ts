const TOPIC_SUGGESTIONS_OPEN = '<topic_suggestions>';
const TOPIC_SUGGESTIONS_CLOSE = '</topic_suggestions>';

export interface TopicSuggestionParseResult {
  visibleText: string;
  topicIds?: string[];
}

export class TopicSuggestionsStreamParser {
  private pending = '';
  private captured = '';
  private capturing = false;
  private foundControlBlock = false;

  get hasControlBlock(): boolean {
    return this.foundControlBlock;
  }

  push(delta: string): TopicSuggestionParseResult {
    if (!delta) return { visibleText: '' };
    if (this.capturing) return this.capture(delta);

    this.pending += delta;
    const openingIndex = this.pending.indexOf(TOPIC_SUGGESTIONS_OPEN);
    if (openingIndex >= 0) {
      this.foundControlBlock = true;
      const visibleText = this.pending.slice(0, openingIndex);
      const remainder = this.pending.slice(openingIndex + TOPIC_SUGGESTIONS_OPEN.length);
      this.pending = '';
      this.capturing = true;
      const capturedResult = this.capture(remainder);
      return {
        visibleText: `${visibleText}${capturedResult.visibleText}`,
        topicIds: capturedResult.topicIds,
      };
    }

    const bufferedSuffixLength = this.openingTagPrefixSuffixLength(this.pending);
    const visibleText = this.pending.slice(0, this.pending.length - bufferedSuffixLength);
    this.pending = this.pending.slice(this.pending.length - bufferedSuffixLength);
    return { visibleText };
  }

  finish(): TopicSuggestionParseResult {
    if (this.capturing) {
      this.captured = '';
      this.capturing = false;
      return { visibleText: '' };
    }

    const visibleText = TOPIC_SUGGESTIONS_OPEN.startsWith(this.pending)
      ? ''
      : this.pending;
    this.pending = '';
    return { visibleText };
  }

  private capture(delta: string): TopicSuggestionParseResult {
    this.captured += delta;
    const closingIndex = this.captured.indexOf(TOPIC_SUGGESTIONS_CLOSE);
    if (closingIndex < 0) return { visibleText: '' };

    const jsonText = this.captured.slice(0, closingIndex).trim();
    const remainder = this.captured.slice(closingIndex + TOPIC_SUGGESTIONS_CLOSE.length);
    this.captured = '';
    this.capturing = false;

    const remainderResult = this.push(remainder);
    return {
      visibleText: remainderResult.visibleText,
      topicIds: parseTopicSuggestionIds(jsonText) ?? remainderResult.topicIds,
    };
  }

  private openingTagPrefixSuffixLength(value: string): number {
    const maxLength = Math.min(value.length, TOPIC_SUGGESTIONS_OPEN.length - 1);
    for (let length = maxLength; length > 0; length -= 1) {
      if (TOPIC_SUGGESTIONS_OPEN.startsWith(value.slice(-length))) return length;
    }
    return 0;
  }
}

export function parseTopicSuggestionIds(value: string): string[] | undefined {
  try {
    const parsed = JSON.parse(value) as { topic_ids?: unknown };
    if (!parsed || !Array.isArray(parsed.topic_ids)) return undefined;

    const topicIds = Array.from(new Set(
      parsed.topic_ids
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim()),
    ));
    return topicIds.length > 0 ? topicIds : undefined;
  } catch {
    return undefined;
  }
}
