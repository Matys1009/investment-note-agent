import { describe, expect, it } from 'vitest';
import {
  extractTrailingCitationLabels,
  findCitationTarget,
  isCitationLabel,
  normalizeCitationLabel,
  stripReferenceLabels,
} from '@/utils/citations';
import type { ChatCitation } from '@/api/chat';

const citations: ChatCitation[] = [{
  noteId: 'note-1',
  title: '测试笔记',
  label: '[1]',
  chunks: [{ label: '[1-3]', chunkIndex: 2 }],
}];

describe('citation utilities', () => {
  it('normalizes bracket, digit and dash variants to canonical labels', () => {
    expect(normalizeCitationLabel('［ １ － ３ ］')).toBe('[1-3]');
    expect(normalizeCitationLabel('【Ｃ１】')).toBe('[C1]');
    expect(isCitationLabel('【１—３】')).toBe(true);
  });

  it('matches normalized labels against canonical citation metadata', () => {
    expect(findCitationTarget(citations, '［１–３］')).toEqual({
      citation: citations[0],
      chunk: citations[0].chunks[0],
    });
  });

  it('extracts and canonicalizes trailing label variants', () => {
    expect(extractTrailingCitationLabels('判断成立【１】 ［１－３］。')).toEqual({
      text: '判断成立。',
      labels: ['[1]', '[1-3]'],
    });
  });

  it('strips note and archive label variants from display-only text', () => {
    expect(stripReferenceLabels('结论[1]，片段 ［１－３］，历史【Ｃ１】。'))
      .toBe('结论，片段，历史。');
  });
});
