export function markdownToPlainText(contentMarkdown: unknown, fallbackSummary: unknown = ''): string {
  const markdown = String(contentMarkdown || fallbackSummary || '');
  return markdown
    .replace(/\r\n?/g, '\n')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<((?:https?:\/\/|mailto:)[^>]+)>/gi, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => {
      if (!line || /^(```|~~~)/.test(line)) return false;
      if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) return false;

      const tableCells = line.replace(/^\||\|$/g, '').split('|');
      return !(
        tableCells.length > 1
        && tableCells.every((cell) => /^\s*:?-{3,}:?\s*$/.test(cell))
      );
    })
    .map((line) => line
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>+\s?/, '')
      .replace(/^[-+*]\s+(?:\[[ xX]\]\s+)?/, '')
      .replace(/^\d+[.)]\s+/, '')
      .replace(/^\||\|$/g, '')
      .replace(/\s*\|\s*/g, ' · ')
      .replace(/[`*_~]/g, '')
      .replace(/\\([\\`*_{}\[\]()#+\-.!|>])/g, '$1')
      .trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildNotePreview(contentMarkdown: unknown, fallbackSummary: unknown = ''): string {
  const plainText = markdownToPlainText(contentMarkdown, fallbackSummary);
  return plainText.length > 140 ? `${plainText.slice(0, 140).trimEnd()}...` : plainText;
}
