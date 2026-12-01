import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { StructuredAnswer } from '@/components/StructuredAnswer';
import { renderWithRouter } from '../test-utils';
import type { ChatCitation } from '@/api/chat';

const sampleCitations: ChatCitation[] = [
  {
    noteId: 'n1',
    title: 'AI 行业行情笔记',
    label: '[1]',
    chunks: [
      { chunkIndex: 0, anchorId: 'anchor-1', label: '[1-1]', content: '片段内容一' },
      { chunkIndex: 1, anchorId: 'anchor-2', label: '[1-2]', content: '片段内容二' },
    ],
  },
  {
    noteId: 'n2',
    title: '半导体周期笔记',
    label: '[2]',
    chunks: [{ chunkIndex: 0, anchorId: 'anchor-3', label: '[2-1]', content: '片段内容三' }],
  },
];

describe('StructuredAnswer', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders dynamic Markdown sections with note citation icons', () => {
    renderWithRouter(
      <StructuredAnswer source={`## 业绩超预期的主要原因

AI 行业股票行情出现波动。[1-1]

## 后续观察重点

仍需观察财报兑现节奏。[2]`} citations={sampleCitations} />,
    );

    expect(screen.getByRole('heading', { level: 2, name: '业绩超预期的主要原因' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: '后续观察重点' })).toBeInTheDocument();
    expect(screen.getByText('AI 行业股票行情出现波动。')).toBeInTheDocument();
    const first = screen.getByRole('link', { name: '查看引用：AI 行业行情笔记' });
    expect(first).toHaveClass('markdown-citation-icon');
    expect(first.querySelector('.mdi--book-open-page-variant-outline')).toBeInTheDocument();
    expect(first).toHaveAttribute('href', '/notes/n1?from=chat&chunkAnchor=anchor-1');
    const second = screen.getByRole('link', { name: '查看引用：半导体周期笔记' });
    expect(second.querySelector('.mdi--book-open-page-variant-outline')).toBeInTheDocument();
    expect(second).toHaveAttribute('href', '/notes/n2?from=chat');
  });

  it('opens a chunk citation from Markdown body in recall mode', () => {
    const onCitationClick = vi.fn();
    renderWithRouter(
      <StructuredAnswer
        source={`## 核心结论

AI 行业股票行情出现波动。[1-2]`}
        citations={sampleCitations}
        onCitationClick={onCitationClick}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '查看引用：AI 行业行情笔记' }));
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], sampleCitations[0].chunks[1]);
  });

  it('renders long plain text as ordinary Markdown without a generated heading', () => {
    renderWithRouter(
      <StructuredAnswer
        source="公司业绩明显超预期，主要由 AI 投资、工控需求恢复和机器人业务放量驱动。[1] 同时估值已经反映较高成长预期，需要继续观察订单兑现和毛利率稳定性。若后续需求不及预期，股价可能面临回撤风险。"
        citations={sampleCitations}
      />,
    );

    expect(screen.queryByRole('heading', { level: 2, name: '回答' })).not.toBeInTheDocument();
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    expect(screen.getByText(/公司业绩明显超预期/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '查看引用：AI 行业行情笔记' }).querySelector('.mdi--book-open-page-variant-outline')).toBeInTheDocument();
  });

  it('uses stable wrapping only while the answer is streaming', () => {
    const { container, rerender } = renderWithRouter(
      <StructuredAnswer source="正在持续生成的回答内容。" streaming />,
    );

    expect(container.querySelector('.assistant-answer-markdown')).toHaveClass('is-streaming');

    rerender(<StructuredAnswer source="已经生成完成的回答内容。" />);

    expect(container.querySelector('.assistant-answer-markdown')).not.toHaveClass('is-streaming');
  });

  it('keeps a complete Markdown document in its native heading hierarchy', () => {
    const { container } = renderWithRouter(
      <StructuredAnswer source={`# 项目文档示例

正文介绍。

## 1. 项目简介

### 1.1 技术架构

- React
- TypeScript

| 姓名 | 部门 |
| --- | --- |
| 张伟 | 市场部 |

\`\`\`ts
const value = 1;
\`\`\`

[访问官网](https://example.com)`} />,
    );

    expect(screen.getByRole('heading', { level: 1, name: '项目文档示例' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: '1. 项目简介' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: '1.1 技术架构' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '回答' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(container.querySelector('pre code')).toHaveTextContent('const value = 1;');
    expect(screen.getByRole('link', { name: '访问官网' })).toHaveAttribute('href', 'https://example.com');
  });
});
