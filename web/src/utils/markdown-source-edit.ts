export interface MarkdownSourceEdit {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export type MarkdownSourceBlockFormat =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'blockquote'
  | 'bulletList'
  | 'orderedList';

function replaceSelectedLines(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  transform: (lines: string[]) => string[],
): MarkdownSourceEdit {
  const lineStart = value.lastIndexOf('\n', Math.max(0, selectionStart - 1)) + 1;
  const effectiveEnd = selectionEnd > selectionStart && value[selectionEnd - 1] === '\n'
    ? selectionEnd - 1
    : selectionEnd;
  const nextLineBreak = value.indexOf('\n', effectiveEnd);
  const lineEnd = nextLineBreak === -1 ? value.length : nextLineBreak;
  const original = value.slice(lineStart, lineEnd);
  const replacement = transform(original.split('\n')).join('\n');
  const collapsed = selectionStart === selectionEnd;
  const cursor = Math.max(
    lineStart,
    Math.min(lineStart + replacement.length, selectionStart + replacement.length - original.length),
  );

  return {
    value: `${value.slice(0, lineStart)}${replacement}${value.slice(lineEnd)}`,
    selectionStart: collapsed ? cursor : lineStart,
    selectionEnd: collapsed ? cursor : lineStart + replacement.length,
  };
}

function stripHeading(line: string): string {
  return line.replace(/^(\s*)#{1,6}[ \t]+/, '$1');
}

function stripListMarker(line: string): string {
  return line.replace(/^(\s*)(?:[-+*]|\d+\.)[ \t]+/, '$1');
}

function addAfterIndent(line: string, marker: string): string {
  if (!line.trim()) return line;
  return line.replace(/^(\s*)/, `$1${marker}`);
}

export function applyMarkdownBlockFormat(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  format: MarkdownSourceBlockFormat,
): MarkdownSourceEdit {
  if (selectionStart === selectionEnd && format !== 'paragraph') {
    const lineStart = value.lastIndexOf('\n', Math.max(0, selectionStart - 1)) + 1;
    const nextLineBreak = value.indexOf('\n', selectionStart);
    const lineEnd = nextLineBreak === -1 ? value.length : nextLineBreak;
    const currentLine = value.slice(lineStart, lineEnd);

    if (!currentLine.trim()) {
      const indent = currentLine.match(/^\s*/)?.[0] ?? '';
      const marker = format === 'heading1'
        ? '# '
        : format === 'heading2'
          ? '## '
          : format === 'heading3'
            ? '### '
            : format === 'blockquote'
              ? '> '
              : format === 'orderedList'
                ? '1. '
                : '- ';
      const replacement = `${indent}${marker}`;
      const cursor = lineStart + replacement.length;

      return {
        value: `${value.slice(0, lineStart)}${replacement}${value.slice(lineEnd)}`,
        selectionStart: cursor,
        selectionEnd: cursor,
      };
    }
  }

  return replaceSelectedLines(value, selectionStart, selectionEnd, (lines) => {
    const nonEmptyLines = lines.filter((line) => line.trim());

    if (format === 'paragraph') {
      return lines.map(stripHeading);
    }

    if (format.startsWith('heading')) {
      const level = Number(format.slice(-1));
      const marker = `${'#'.repeat(level)} `;
      const alreadyActive = nonEmptyLines.length > 0
        && nonEmptyLines.every((line) => new RegExp(`^\\s*#{${level}}[ \\t]+`).test(line));
      return lines.map((line) => {
        const plainLine = stripHeading(line);
        return alreadyActive ? plainLine : addAfterIndent(plainLine, marker);
      });
    }

    if (format === 'blockquote') {
      const alreadyActive = nonEmptyLines.length > 0
        && nonEmptyLines.every((line) => /^\s*>[ \t]?/.test(line));
      return lines.map((line) => {
        if (!line.trim()) return line;
        if (alreadyActive) return line.replace(/^(\s*)>[ \t]?/, '$1');
        return addAfterIndent(line, '> ');
      });
    }

    const ordered = format === 'orderedList';
    const activePattern = ordered ? /^\s*\d+\.[ \t]+/ : /^\s*[-+*][ \t]+/;
    const alreadyActive = nonEmptyLines.length > 0 && nonEmptyLines.every((line) => activePattern.test(line));
    let itemIndex = 0;
    return lines.map((line) => {
      if (!line.trim()) return line;
      const plainLine = stripListMarker(line);
      if (alreadyActive) return plainLine;
      itemIndex += 1;
      return addAfterIndent(plainLine, ordered ? `${itemIndex}. ` : '- ');
    });
  });
}

export function wrapMarkdownSelection(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  before: string,
  after: string,
  placeholder = '',
): MarkdownSourceEdit {
  const selected = value.slice(selectionStart, selectionEnd);
  const content = selected || placeholder;
  const replacement = `${before}${content}${after}`;
  const contentStart = selectionStart + before.length;

  return {
    value: `${value.slice(0, selectionStart)}${replacement}${value.slice(selectionEnd)}`,
    selectionStart: contentStart,
    selectionEnd: contentStart + content.length,
  };
}

export function insertMarkdownBlock(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  block: string,
  selectOffset = 0,
  selectLength = 0,
): MarkdownSourceEdit {
  const before = value.slice(0, selectionStart);
  const after = value.slice(selectionEnd);
  const prefix = !before
    ? ''
    : before.endsWith('\n\n')
      ? ''
      : before.endsWith('\n')
        ? '\n'
        : '\n\n';
  const suffix = !after
    ? ''
    : after.startsWith('\n\n')
      ? ''
      : after.startsWith('\n')
        ? '\n'
        : '\n\n';
  const replacement = `${prefix}${block}${suffix}`;
  const blockStart = selectionStart + prefix.length;
  const cursor = blockStart + block.length;

  return {
    value: `${value.slice(0, selectionStart)}${replacement}${value.slice(selectionEnd)}`,
    selectionStart: selectLength > 0 ? blockStart + selectOffset : cursor,
    selectionEnd: selectLength > 0 ? blockStart + selectOffset + selectLength : cursor,
  };
}

export function createMarkdownTable(rowCount: number, columnCount: number): string {
  const header = `| ${Array.from({ length: columnCount }, (_, index) => `列 ${index + 1}`).join(' | ')} |`;
  const separator = `| ${Array.from({ length: columnCount }, () => '---').join(' | ')} |`;
  const rows = Array.from(
    { length: Math.max(1, rowCount - 1) },
    () => `| ${Array.from({ length: columnCount }, () => ' ').join(' | ')} |`,
  );
  return [header, separator, ...rows].join('\n');
}

export function continueMarkdownList(
  value: string,
  selectionStart: number,
  selectionEnd: number,
): MarkdownSourceEdit | null {
  if (selectionStart !== selectionEnd) return null;

  const lineStart = value.lastIndexOf('\n', Math.max(0, selectionStart - 1)) + 1;
  const nextLineBreak = value.indexOf('\n', selectionStart);
  const lineEnd = nextLineBreak === -1 ? value.length : nextLineBreak;
  const line = value.slice(lineStart, lineEnd);
  const unorderedMatch = line.match(/^(\s*)([-+*])[ \t]+(.*)$/);
  const orderedMatch = line.match(/^(\s*)(\d+)([.)])[ \t]+(.*)$/);
  if (!unorderedMatch && !orderedMatch) return null;

  const content = unorderedMatch?.[3] ?? orderedMatch?.[4] ?? '';
  if (!content.trim()) {
    const replacement = lineEnd === value.length ? '\n' : '';
    const cursor = lineStart + replacement.length;
    return {
      value: `${value.slice(0, lineStart)}${replacement}${value.slice(lineEnd)}`,
      selectionStart: cursor,
      selectionEnd: cursor,
    };
  }

  const indent = unorderedMatch?.[1] ?? orderedMatch?.[1] ?? '';
  const marker = unorderedMatch
    ? `${unorderedMatch[2]} `
    : `${Number(orderedMatch?.[2] ?? 0) + 1}${orderedMatch?.[3] ?? '.'} `;
  const insertion = `\n${indent}${marker}`;
  const cursor = selectionStart + insertion.length;

  return {
    value: `${value.slice(0, selectionStart)}${insertion}${value.slice(selectionEnd)}`,
    selectionStart: cursor,
    selectionEnd: cursor,
  };
}
