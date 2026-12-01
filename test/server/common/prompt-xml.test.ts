import { describe, expect, it } from 'vitest';
import { buildPromptXml, PROMPT_XML_INTROS } from '../../../server/src/common/prompt-xml';

describe('prompt XML', () => {
  it('places the input description before the dynamic content', () => {
    expect(buildPromptXml('user_query', '分析黄金')).toBe([
      '<user_query>',
      PROMPT_XML_INTROS.user_query,
      '分析黄金',
      '</user_query>',
    ].join('\n'));
  });

  it('adds the user profile description during initial construction', () => {
    expect(buildPromptXml('user_profile', '- 偏好先给结论', {
      attributes: { version: 3 },
    })).toBe([
      '<user_profile version="3">',
      '这是你长期观察用户行为同时与用户沟通记录下的用户画像：',
      '- 偏好先给结论',
      '</user_profile>',
    ].join('\n'));
  });

  it('does not duplicate a description when rewrapping existing XML', () => {
    const initial = buildPromptXml('chat_archive', '无');
    expect(buildPromptXml('chat_archive', initial)).toBe(initial);
  });

  it('wraps current topic session context with its input description', () => {
    expect(buildPromptXml('session_context', '无')).toBe([
      '<session_context>',
      PROMPT_XML_INTROS.session_context,
      '无',
      '</session_context>',
    ].join('\n'));
  });
});
