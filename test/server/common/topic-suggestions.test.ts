import { describe, expect, it } from 'vitest';
import {
  parseTopicSuggestionIds,
  TopicSuggestionsStreamParser,
} from '../../../server/src/common/topic-suggestions';

describe('TopicSuggestionsStreamParser', () => {
  it('hides a control block split across deltas and parses topic ids', () => {
    const parser = new TopicSuggestionsStreamParser();
    const outputs = [
      parser.push('## 核心结论\n回答正文。\n\n<topic_sug'),
      parser.push('gestions>\n{"topic_ids":["topic-1","topic-2"]}\n</topic_'),
      parser.push('suggestions>'),
      parser.finish(),
    ];

    expect(outputs.map((item) => item.visibleText).join('')).toBe('## 核心结论\n回答正文。\n\n');
    expect(outputs.flatMap((item) => item.topicIds ?? [])).toEqual(['topic-1', 'topic-2']);
  });

  it('keeps normal XML-like text visible when it is not the control block', () => {
    const parser = new TopicSuggestionsStreamParser();
    expect(parser.push('正文包含 <topic_note>普通内容</topic_note>。').visibleText)
      .toBe('正文包含 <topic_note>普通内容</topic_note>。');
    expect(parser.finish().visibleText).toBe('');
  });

  it('hides malformed or incomplete control blocks', () => {
    const parser = new TopicSuggestionsStreamParser();
    expect(parser.push('正文<topic_suggestions>{invalid').visibleText).toBe('正文');
    expect(parser.finish()).toEqual({ visibleText: '' });
  });
});

describe('parseTopicSuggestionIds', () => {
  it('trims and deduplicates valid string ids', () => {
    expect(parseTopicSuggestionIds(JSON.stringify({
      topic_ids: [' a ', 'a', 'b', 3, 'c', 'd'],
    }))).toEqual(['a', 'b', 'c', 'd']);
  });
});
