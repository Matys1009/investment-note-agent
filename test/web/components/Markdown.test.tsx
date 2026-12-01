import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Markdown, MarkdownInline } from '@/components/Markdown';
import { renderWithRouter } from '../test-utils';
import type { ChatArchiveReference, ChatCitation } from '@/api/chat';

const sampleCitations: ChatCitation[] = [
  {
    noteId: 'n1',
    title: '健合集团：百亿营收，只赚1.96亿',
    label: '[1]',
    chunks: [
      { chunkIndex: 0, anchorId: 'anchor-1', label: '[1-1]', content: '片段内容一' },
      { chunkIndex: 1, anchorId: 'anchor-2', label: '[1-2]', content: '片段内容二' },
      { chunkIndex: 2, anchorId: 'anchor-1-3', label: '[1-3]', content: '片段内容三' },
    ],
  },
];

const noteOnlyCitations: ChatCitation[] = [
  {
    noteId: 'n2',
    title: '无片段笔记',
    label: '[2]',
    chunks: [],
  },
];

const groupedCitations: ChatCitation[] = [
  sampleCitations[0],
  {
    noteId: 'n3',
    title: '半导体周期跟踪',
    label: '[2]',
    chunks: [{ chunkIndex: 0, anchorId: 'anchor-3', label: '[2-1]', content: '周期片段' }],
  },
];

const archiveReferences: ChatArchiveReference[] = [{
  label: '[C1]',
  topicId: 'topic-1',
  topicTitle: '机器人行业的核心变量',
  topicSummary: '聚焦需求、成本与国产化率。',
  sessionId: 'session-history',
  sessionTitle: '历史机器人讨论',
  roundIds: ['query-1'],
  startedAt: '2026-07-01T10:00:00',
  endedAt: '2026-07-01T10:05:00',
}];

const groupedArchiveReferences: ChatArchiveReference[] = [
  archiveReferences[0],
  {
    label: '[C2]',
    topicId: 'topic-2',
    topicTitle: '机器人量产节奏',
    topicSummary: '跟踪订单和交付。',
    sessionId: 'session-production',
    sessionTitle: '机器人量产讨论',
    roundIds: ['query-2'],
    startedAt: '2026-07-02T10:00:00',
    endedAt: '2026-07-02T10:05:00',
  },
  {
    label: '[C3]',
    topicId: 'topic-3',
    topicTitle: '机器人供应链验证',
    topicSummary: '跟踪供应链验证。',
    sessionId: 'session-supply-chain',
    sessionTitle: '机器人供应链讨论',
    roundIds: ['query-3'],
    startedAt: '2026-07-03T10:00:00',
    endedAt: '2026-07-03T10:05:00',
  },
];

describe('Markdown', () => {
  afterEach(() => {
    cleanup();
  });
  it('renders headings', () => {
    render(<Markdown source="# Title" />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Title');
  });

  it('renders citation labels inside headings as note icons', () => {
    const onCitationClick = vi.fn();
    renderWithRouter(
      <Markdown
        source="### 笔记 [1]"
        citations={sampleCitations}
        onCitationClick={onCitationClick}
      />,
    );

    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('笔记');
    expect(screen.queryByText('[1]')).not.toBeInTheDocument();
    const citation = screen.getByRole('button', { name: '查看引用：健合集团：百亿营收，只赚1.96亿' });
    expect(citation).toHaveClass('markdown-citation-icon');
    expect(citation.querySelector('.mdi--book-open-page-variant-outline')).toBeInTheDocument();
    fireEvent.click(citation);
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], undefined);
  });

  it('renders chat archive labels as conversation icons', () => {
    const onArchiveReferenceClick = vi.fn();
    render(
      <Markdown
        source="我们之前讨论过需求、成本和国产化率。[C1]"
        archiveReferences={archiveReferences}
        onArchiveReferenceClick={onArchiveReferenceClick}
      />,
    );

    const badge = screen.getByRole('button', { name: '查看历史会话引用：机器人行业的核心变量' });
    expect(badge).toHaveClass('markdown-chat-citation-icon');
    expect(badge.querySelector('.fluent--chat-48-regular')).toBeInTheDocument();
    expect(screen.queryByText('[C1]')).not.toBeInTheDocument();
    fireEvent.click(badge);
    expect(onArchiveReferenceClick).toHaveBeenCalledWith(archiveReferences[0]);
  });

  it('merges adjacent chat archive labels into one conversation icon', () => {
    const onArchiveReferenceClick = vi.fn();
    const onArchiveReferenceGroupClick = vi.fn();
    render(
      <Markdown
        source="信用周期正在形成。[C1][C2][C3]"
        archiveReferences={groupedArchiveReferences}
        onArchiveReferenceClick={onArchiveReferenceClick}
        onArchiveReferenceGroupClick={onArchiveReferenceGroupClick}
      />,
    );

    const groupIcon = screen.getByRole('button', { name: '查看 3 个历史会话引用' });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(groupIcon.querySelector('.fluent--chat-48-regular')).toBeInTheDocument();
    fireEvent.click(groupIcon);
    expect(onArchiveReferenceGroupClick).toHaveBeenCalledWith(groupedArchiveReferences);
    expect(onArchiveReferenceClick).not.toHaveBeenCalled();
  });

  it('resolves Chinese and full-width citation brackets through canonical labels', () => {
    const onCitationClick = vi.fn();
    renderWithRouter(
      <Markdown
        source="核心判断【1】；片段依据［1-2］。"
        citations={sampleCitations}
        onCitationClick={onCitationClick}
      />,
    );

    const badge = screen.getByRole('button', { name: '查看引用：健合集团：百亿营收，只赚1.96亿' });
    expect(badge.querySelector('.mdi--book-open-page-variant-outline')).toBeInTheDocument();
    expect(screen.queryByText('【1】')).not.toBeInTheDocument();
    expect(screen.queryByText('［1-2］')).not.toBeInTheDocument();
    fireEvent.click(badge);
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], undefined);
  });

  it('uses the canonical chunk target for a Chinese-bracket citation', () => {
    const onCitationClick = vi.fn();
    renderWithRouter(
      <Markdown
        source="片段依据【1-2】。"
        citations={sampleCitations}
        onCitationClick={onCitationClick}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '查看引用：健合集团：百亿营收，只赚1.96亿' }));
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], sampleCitations[0].chunks[1]);
  });

  it('preserves Chinese citation brackets when no matching reference exists', () => {
    renderWithRouter(
      <Markdown
        source="无法匹配【9】和［9-2］。"
        citations={sampleCitations}
      />,
    );

    expect(screen.getByText('无法匹配【9】和［9-2］。')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /查看引用/ })).not.toBeInTheDocument();
  });

  it('renders note and chat citations wrapped in inline code while preserving normal code', () => {
    const onCitationClick = vi.fn();
    const onArchiveReferenceClick = vi.fn();
    renderWithRouter(
      <Markdown
        source="估值承压 `[1-1]`，后续仍需验证 `[1-2]`；历史讨论见 `[C1]`，指标为 `ROE`。"
        citations={sampleCitations}
        onCitationClick={onCitationClick}
        archiveReferences={archiveReferences}
        onArchiveReferenceClick={onArchiveReferenceClick}
      />,
    );

    const noteBadge = screen.getByRole('button', { name: '查看引用：健合集团：百亿营收，只赚1.96亿' });
    const archiveBadge = screen.getByRole('button', { name: '查看历史会话引用：机器人行业的核心变量' });
    expect(screen.getAllByRole('button', { name: '查看引用：健合集团：百亿营收，只赚1.96亿' })).toHaveLength(1);
    expect(screen.queryByText('[1-1]')).not.toBeInTheDocument();
    expect(screen.queryByText('[1-2]')).not.toBeInTheDocument();
    expect(screen.queryByText('[C1]')).not.toBeInTheDocument();
    expect(screen.getByText('ROE')).toHaveProperty('tagName', 'CODE');

    fireEvent.click(noteBadge);
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], sampleCitations[0].chunks[0]);
    fireEvent.click(archiveBadge);
    expect(onArchiveReferenceClick).toHaveBeenCalledWith(archiveReferences[0]);
  });

  it('renders bold text', () => {
    render(<Markdown source="**bold**" />);
    expect(screen.getByText('bold')).toHaveProperty('tagName', 'STRONG');
  });

  it('renders lists', () => {
    render(<Markdown source={"- item one\n- item two"} />);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
  });

  it('renders blockquotes', () => {
    render(<Markdown source="> quoted" />);
    expect(screen.getByText('quoted')).toBeInTheDocument();
  });

  it('renders links', () => {
    render(<Markdown source="[link](https://example.com)" />);
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://example.com');
  });

  it('renders citations next to ordinary Markdown links without nesting interactive elements', () => {
    const onCitationClick = vi.fn();
    renderWithRouter(
      <Markdown
        source="公告见[原文](https://example.com)，核心结论[1-2]。"
        citations={sampleCitations}
        onCitationClick={onCitationClick}
      />,
    );

    expect(screen.getByRole('link', { name: '原文' })).toHaveAttribute('href', 'https://example.com');
    expect(screen.queryByText('[1-2]')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看引用：健合集团：百亿营收，只赚1.96亿' }));
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], sampleCitations[0].chunks[1]);
  });

  it('keeps Milkdown empty table cells inside a valid GFM table', () => {
    render(
      <Markdown
        source={[
          '| nidwa | dwa | <br /> |',
          '| :--- | :--- | :--- |',
          '| <br /> | <br /> | <br /> |',
          '| <br /> | <br /> | <br /> |',
        ].join('\n')}
      />,
    );

    const table = screen.getByRole('table');
    expect(table).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(3);
    expect(screen.getAllByRole('cell')).toHaveLength(6);
    expect(table).toHaveTextContent('nidwa');
    expect(table).toHaveTextContent('dwa');
  });

  it('scrolls an overflowing table by dragging it horizontally with the mouse', () => {
    render(
      <Markdown
        source={[
          '| 信号层 | 状态 | 证据与解释 |',
          '| --- | --- | --- |',
          '| 政策 | 稳定偏约束 | [查看政策原文](https://example.com) |',
        ].join('\n')}
      />,
    );

    const table = screen.getByRole('table');
    const wrapper = table.parentElement as HTMLDivElement;
    const link = screen.getByRole('link', { name: '查看政策原文' });
    Object.defineProperties(wrapper, {
      clientWidth: { configurable: true, value: 240 },
      scrollWidth: { configurable: true, value: 640 },
      scrollLeft: { configurable: true, writable: true, value: 40 },
    });

    fireEvent.pointerDown(wrapper, {
      button: 0,
      clientX: 180,
      pointerId: 1,
      pointerType: 'mouse',
    });
    fireEvent.pointerMove(wrapper, {
      clientX: 100,
      pointerId: 1,
      pointerType: 'mouse',
    });

    expect(wrapper).toHaveClass('is-dragging');
    expect(wrapper.scrollLeft).toBe(120);

    fireEvent.pointerUp(wrapper, { pointerId: 1, pointerType: 'mouse' });
    expect(wrapper).not.toHaveClass('is-dragging');
    expect(fireEvent.click(link)).toBe(false);
  });

  it('renders citation labels in table headers and cells, including typographic dashes', () => {
    const onCitationClick = vi.fn();
    renderWithRouter(
      <Markdown
        source={[
          '| 维度 | 证据[1] |',
          '| --- | --- |',
          '| 估值评价 | 微小 miss 即触发抛售［１－３］ |',
        ].join('\n')}
        citations={sampleCitations}
        onCitationClick={onCitationClick}
      />,
    );

    const citationButtons = screen.getAllByRole('button', { name: '查看引用：健合集团：百亿营收，只赚1.96亿' });
    expect(citationButtons).toHaveLength(2);
    expect(screen.queryByText('[1]')).not.toBeInTheDocument();
    expect(screen.queryByText('［１－３］')).not.toBeInTheDocument();

    fireEvent.click(citationButtons[1]);
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], sampleCitations[0].chunks[2]);
  });

  it('renders reference notes without chunk target', () => {
    renderWithRouter(
      <Markdown
        source="### 参考笔记\n- [1]《健合集团：百亿营收，只赚1.96亿》"
        citations={sampleCitations}
      />,
    );
    const link = screen.getByRole('link', { name: /\[1\]《健合集团/ });
    expect(link).toHaveAttribute('href', '/notes/n1');
  });

  it('renders reference notes when there is whitespace before the title', () => {
    renderWithRouter(
      <Markdown
        source="### 参考笔记\n- [1] 《健合集团：百亿营收，只赚1.96亿》"
        citations={sampleCitations}
      />,
    );
    const link = screen.getByRole('link', { name: /\[1\]《健合集团/ });
    expect(link).toHaveAttribute('href', '/notes/n1');
  });

  it('renders reference notes and chunk links with full-width labels', () => {
    const onCitationClick = vi.fn();
    renderWithRouter(
      <Markdown
        source="### 参考笔记\n- 【１】《健合集团：百亿营收，只赚1.96亿》；引用片段：［１－３］"
        citations={sampleCitations}
        onCitationClick={onCitationClick}
      />,
    );

    fireEvent.click(screen.getByRole('link', { name: /【１】《健合集团/ }));
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], undefined);
    fireEvent.click(screen.getByRole('link', { name: '［１－３］' }));
    expect(onCitationClick).toHaveBeenLastCalledWith(sampleCitations[0], sampleCitations[0].chunks[2]);
  });

  it('keeps note-only reference links at the note detail page', () => {
    renderWithRouter(
      <Markdown
        source="### 参考笔记\n- [2]《无片段笔记》"
        citations={noteOnlyCitations}
      />,
    );
    const link = screen.getByRole('link', { name: /\[2\]《无片段笔记/ });
    expect(link).toHaveAttribute('href', '/notes/n2');
  });

  it('renders fragment labels with chunk anchor', () => {
    renderWithRouter(
      <Markdown
        source="### 参考笔记\n- [1]《健合集团：百亿营收，只赚1.96亿》；引用片段：[1-1]"
        citations={sampleCitations}
      />,
    );
    const link = screen.getByRole('link', { name: '[1-1]' });
    expect(link).toHaveAttribute('href', '/notes/n1?chunkAnchor=anchor-1');
  });

  it('renders second fragment labels with their own chunk anchor', () => {
    renderWithRouter(
      <Markdown
        source="引用片段：[1-2]"
        citations={sampleCitations}
      />,
    );
    const link = screen.getByRole('link', { name: '[1-2]' });
    expect(link).toHaveAttribute('href', '/notes/n1?chunkAnchor=anchor-2');
  });

  it('renders inline chunk labels in the middle of a sentence as note icons', () => {
    renderWithRouter(
      <Markdown
        source="美光科技两天跌超 15%，7月1日单日市值蒸发 1380 亿美元[1-1]；闪迪两日累计跌超 24%。"
        citations={sampleCitations}
      />,
    );

    const link = screen.getByRole('link', { name: '查看引用：健合集团：百亿营收，只赚1.96亿' });
    expect(link).toHaveClass('markdown-citation-icon');
    expect(link.querySelector('.mdi--book-open-page-variant-outline')).toBeInTheDocument();
    expect(link).toHaveAttribute('href', '/notes/n1?from=chat&chunkAnchor=anchor-1');
    expect(screen.queryByText('[1-1]')).not.toBeInTheDocument();
  });

  it('removes repeated same-note citation labels after rendering one note icon', () => {
    renderWithRouter(
      <Markdown
        source="美光上半年涨超300%，闪迪涨超850%[1-1]。当情绪出现裂痕，也可能引发价格大幅调整[1-2]。"
        citations={sampleCitations}
      />,
    );

    expect(screen.getAllByRole('link', { name: '查看引用：健合集团：百亿营收，只赚1.96亿' })).toHaveLength(1);
    expect(screen.queryByText('[1-1]')).not.toBeInTheDocument();
    expect(screen.queryByText('[1-2]')).not.toBeInTheDocument();
  });

  it('merges adjacent citations from multiple notes into one recall-list icon', () => {
    const onCitationClick = vi.fn();
    const onCitationGroupClick = vi.fn();
    renderWithRouter(
      <Markdown
        source="需求与供给判断由两篇笔记共同支持。[1-1][2-1]"
        citations={groupedCitations}
        onCitationClick={onCitationClick}
        onCitationGroupClick={onCitationGroupClick}
      />,
    );

    const groupIcon = screen.getByRole('button', { name: '查看 2 篇笔记引用' });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(groupIcon.querySelector('.mdi--book-open-page-variant-outline')).toBeInTheDocument();
    fireEvent.click(groupIcon);
    expect(onCitationGroupClick).toHaveBeenCalledWith([
      { ...groupedCitations[0], chunks: [groupedCitations[0].chunks[0]] },
      groupedCitations[1],
    ]);
    expect(onCitationClick).not.toHaveBeenCalled();
  });

  it('opens one note directly at its first adjacent cited chunk', () => {
    const onCitationClick = vi.fn();
    const onCitationGroupClick = vi.fn();
    renderWithRouter(
      <Markdown
        source="同一篇笔记的两个片段共同支持该判断。[1-1][1-2]"
        citations={sampleCitations}
        onCitationClick={onCitationClick}
        onCitationGroupClick={onCitationGroupClick}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '查看引用：健合集团：百亿营收，只赚1.96亿' }));
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], sampleCitations[0].chunks[0]);
    expect(onCitationGroupClick).not.toHaveBeenCalled();
  });

  it('does not pass a chunk when clicking a reference note in recall mode', () => {
    const onCitationClick = vi.fn();
    renderWithRouter(
      <Markdown
        source="### 参考笔记\n- [1]《健合集团：百亿营收，只赚1.96亿》"
        citations={sampleCitations}
        onCitationClick={onCitationClick}
      />,
    );
    fireEvent.click(screen.getByRole('link', { name: /\[1\]《健合集团/ }));
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], undefined);
  });

  it('passes the exact chunk when clicking a fragment label in recall mode', () => {
    const onCitationClick = vi.fn();
    renderWithRouter(
      <Markdown
        source="引用片段：[1-2]"
        citations={sampleCitations}
        onCitationClick={onCitationClick}
      />,
    );
    fireEvent.click(screen.getByRole('link', { name: '[1-2]' }));
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], sampleCitations[0].chunks[1]);
  });
});


describe('MarkdownInline', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders inline Markdown without block wrappers', () => {
    const { container } = render(<h2><MarkdownInline source="**核心结论** and `ROE`" /></h2>);

    expect(screen.getByText('核心结论')).toHaveProperty('tagName', 'STRONG');
    expect(screen.getByText('ROE')).toHaveProperty('tagName', 'CODE');
    expect(container.querySelector('h2 p')).toBeNull();
    expect(container.querySelector('h2 div')).toBeNull();
  });

  it('renders safe links and strips unsafe links inline', () => {
    const { rerender } = render(<h2><MarkdownInline source="[公告](https://example.com)" /></h2>);
    expect(screen.getByRole('link', { name: '公告' })).toHaveAttribute('href', 'https://example.com');

    rerender(<h2><MarkdownInline source="[危险](javascript:alert(1))" /></h2>);
    expect(screen.queryByRole('link', { name: '危险' })).not.toBeInTheDocument();
    expect(screen.getByText('危险')).toBeInTheDocument();
  });

  it('renders note and archive citations in inline Markdown', () => {
    const onCitationClick = vi.fn();
    const onArchiveReferenceClick = vi.fn();
    renderWithRouter(
      <h2>
        <MarkdownInline
          source="结论［１－３］，历史依据【Ｃ１】"
          citations={sampleCitations}
          onCitationClick={onCitationClick}
          archiveReferences={archiveReferences}
          onArchiveReferenceClick={onArchiveReferenceClick}
        />
      </h2>,
    );

    fireEvent.click(screen.getByRole('button', { name: '查看引用：健合集团：百亿营收，只赚1.96亿' }));
    expect(onCitationClick).toHaveBeenCalledWith(sampleCitations[0], sampleCitations[0].chunks[2]);
    fireEvent.click(screen.getByRole('button', { name: '查看历史会话引用：机器人行业的核心变量' }));
    expect(onArchiveReferenceClick).toHaveBeenCalledWith(archiveReferences[0]);
  });
});
