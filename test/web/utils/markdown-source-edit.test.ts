import { describe, expect, it } from 'vitest';
import {
  applyMarkdownBlockFormat,
  continueMarkdownList,
  createMarkdownTable,
  insertMarkdownBlock,
  wrapMarkdownSelection,
} from '@/utils/markdown-source-edit';

describe('markdown source editing', () => {
  it('applies and replaces heading markers on selected lines', () => {
    expect(applyMarkdownBlockFormat('普通段落', 0, 4, 'heading1').value).toBe('# 普通段落');
    expect(applyMarkdownBlockFormat('## 二级标题', 0, 7, 'heading3').value).toBe('### 二级标题');
    expect(applyMarkdownBlockFormat('### 三级标题', 0, 8, 'paragraph').value).toBe('三级标题');
  });

  it('inserts block markers on an empty line and leaves the caret after them', () => {
    expect(applyMarkdownBlockFormat('', 0, 0, 'heading3')).toEqual({
      value: '### ',
      selectionStart: 4,
      selectionEnd: 4,
    });
    expect(applyMarkdownBlockFormat('正文\n', 3, 3, 'bulletList')).toEqual({
      value: '正文\n- ',
      selectionStart: 5,
      selectionEnd: 5,
    });
    expect(applyMarkdownBlockFormat('', 0, 0, 'orderedList')).toEqual({
      value: '1. ',
      selectionStart: 3,
      selectionEnd: 3,
    });
  });

  it('keeps a collapsed caret instead of selecting the whole formatted line', () => {
    expect(applyMarkdownBlockFormat('一段文字', 2, 2, 'heading1')).toEqual({
      value: '# 一段文字',
      selectionStart: 4,
      selectionEnd: 4,
    });
  });

  it('wraps selected text with inline Markdown symbols', () => {
    expect(wrapMarkdownSelection('这是重点内容', 2, 4, '**', '**')).toEqual({
      value: '这是**重点**内容',
      selectionStart: 4,
      selectionEnd: 6,
    });
  });

  it('inserts block Markdown with spacing and a useful cursor selection', () => {
    expect(insertMarkdownBlock('正文', 2, 2, '---').value).toBe('正文\n\n---');
    expect(insertMarkdownBlock('正文\n', 3, 3, '---').value).toBe('正文\n\n---');
    expect(createMarkdownTable(3, 2)).toBe('| 列 1 | 列 2 |\n| --- | --- |\n|   |   |\n|   |   |');
  });

  it('continues unordered and ordered lists on Enter', () => {
    expect(continueMarkdownList('- 第一项', 5, 5)).toEqual({
      value: '- 第一项\n- ',
      selectionStart: 8,
      selectionEnd: 8,
    });
    expect(continueMarkdownList('9. 第九项', 6, 6)).toEqual({
      value: '9. 第九项\n10. ',
      selectionStart: 11,
      selectionEnd: 11,
    });
  });

  it('exits a list when Enter is pressed on an empty generated item', () => {
    expect(continueMarkdownList('- 第一项\n- ', 8, 8)).toEqual({
      value: '- 第一项\n\n',
      selectionStart: 7,
      selectionEnd: 7,
    });
    expect(continueMarkdownList('普通正文', 4, 4)).toBeNull();
  });
});
