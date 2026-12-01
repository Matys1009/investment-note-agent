export interface ImportedFinanceReport {
  title: string;
  source: string;
  publishedAt: string;
  tags: string[];
  body: string;
}

export class FinanceReportParser {
  parse(content: string): ImportedFinanceReport[] {
    const normalized = content.replace(/\r\n/g, "\n");
    const reportBlocks =
      normalized.match(
        /【(?:报道|研报) \d+】[\s\S]*?(?=\n={80}\n【(?:报道|研报) \d+】|\n={80}\n\s*爬取说明|$)/g,
      ) || [];

    return reportBlocks.map((block) => {
      const title = matchField(block, "标题");
      const source = matchField(block, "来源");
      const publishedAt = matchField(block, "发布时间");
      const tags = normalizeTags(matchField(block, "标签"));
      const rawBody = (block.match(/正文：\n([\s\S]*)/)?.[1] || "").replace(
        /\n={80}[\s\S]*$/,
        "",
      );
      const body = cleanImportedFinanceBody(rawBody, title);

      return {
        title,
        source,
        publishedAt,
        tags,
        body,
      };
    });
  }
}

function matchField(block: string, fieldName: string): string {
  return (block.match(new RegExp(`^${fieldName}：([^\n]*)`, "m"))?.[1] || "").trim();
}

function normalizeTags(rawTags: string): string[] {
  return Array.from(
    new Set(
      rawTags
        .split(/[\s、,，]+/)
        .filter(Boolean)
        .map((tag) => tag.replace(/^#/, "").trim())
        .filter(Boolean),
    ),
  );
}

function cleanImportedFinanceBody(rawBody: string, title: string): string {
  const lines = rawBody
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/ /g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);

  const cleanedLines: string[] = [];
  for (const line of lines) {
    if (shouldSkipLine(line, title, cleanedLines.length === 0)) {
      continue;
    }
    if (shouldStopAtLine(line)) {
      break;
    }
    const cleanedLine = removeInlineSourceMarkers(line);
    if (cleanedLine) {
      cleanedLines.push(cleanedLine);
    }
  }

  return removeLoneCodeFence(cleanedLines).join("\n\n").trim();
}

function removeLoneCodeFence(lines: string[]): string[] {
  const fenceIndexes = lines.flatMap((line, index) => (
    /^(?:`{3,}|~{3,})(?:\s*[\w+-]+)?\s*$/.test(line) ? [index] : []
  ));

  if (fenceIndexes.length !== 1) {
    return lines;
  }

  const [loneFenceIndex] = fenceIndexes;
  return lines.filter((_line, index) => index !== loneFenceIndex);
}

function shouldSkipLine(line: string, title: string, isFirstBodyLine: boolean): boolean {
  if (/^[-—_=]{3,}$/.test(line)) {
    return true;
  }
  if (/^(来源|作者|标签|发布时间)：/.test(line)) {
    return true;
  }
  if (/^(图片来源|资料来源|数据来源|信息来源|图表来源|文章来源)：/.test(line)) {
    return true;
  }
  if (/^(打开36氪APP|我要联系|点击图片|扫码|微信搜索|关注36氪|相关推荐|相关阅读|推荐阅读)/.test(line)) {
    return true;
  }
  if (isFirstBodyLine && title && line.startsWith(title) && /\d{4}年\d{1,2}月\d{1,2}日|\d{2}:\d{2}|36氪报道/.test(line)) {
    return true;
  }
  return false;
}

function shouldStopAtLine(line: string): boolean {
  return /^(免责声明|温馨提示|风险提示|版权声明|特别声明|作者介绍|参考资料|参考来源|本文来源|本文来自|本文为|本文仅|本文版权|本内容由)/.test(
    line,
  ) || /(不构成任何投资建议|不构成任何证券投资建议|入市需谨慎|AI ?生成|推荐阅读|相关阅读)/.test(line);
}

function removeInlineSourceMarkers(line: string): string {
  return line
    .replace(/^(图片来源|资料来源|数据来源|信息来源|图表来源|文章来源)：.*$/g, "")
    .replace(/（[^）]*(?:图片来源|资料来源|数据来源|信息来源|图表来源|文章来源|来源)：[^）]*）/g, "")
    .replace(/\([^)]*(?:图片来源|资料来源|数据来源|信息来源|图表来源|文章来源|来源)：[^)]*\)/g, "")
    .replace(/(.+?)(?:图片来源|资料来源|数据来源|信息来源|图表来源|文章来源)：.*$/g, "$1")
    .replace(/(.+?)\s来源：.*$/g, "$1")
    .trim();
}
