import { describe, expect, it } from 'vitest';
import { FinanceReportParser } from '../../../server/src/services/importers/finance-report-parser';

describe('FinanceReportParser', () => {
  it('cleans imported finance report body before persistence', () => {
    const parser = new FinanceReportParser();
    const reports = parser.parse(`================================================================================
【报道 1】
================================================================================
标题：测试投资长文
来源：36氪
发布时间：2026年07月08日
标签：#A股市场 # 投资并购、港股市场
正文：
测试投资长文36氪的朋友们·2026年07月08日 09:00企业信息卡片36氪报道我要联系

第一段正文，保留关键数据100亿元（来源：Wind）。

资料来源：上市公司公告，机构整理

第二段正文。

免责声明：本文不构成任何投资建议。

================================================================================
爬取说明
================================================================================`);

    expect(reports).toHaveLength(1);
    expect(reports[0].tags).toEqual(['A股市场', '投资并购', '港股市场']);
    expect(reports[0].body).toBe('第一段正文，保留关键数据100亿元。\n\n第二段正文。');
  });

  it('supports research report blocks without changing report output shape', () => {
    const parser = new FinanceReportParser();
    const reports = parser.parse(`================================================================================
【研报 1】
================================================================================
标题：AI投资驱动业绩增长
标签：#AI算力、#人形机器人
正文：
事件：公司发布业绩预告（资料来源：公司公告）。

图片来源：公司官网

正文第二段。

================================================================================
【研报 2】
================================================================================
标题：短剧出海打开增长空间
标签：#短剧出海 #AI内容
正文：
正文内容。
`);

    expect(reports).toHaveLength(2);
    expect(reports[0]).toMatchObject({
      title: 'AI投资驱动业绩增长',
      source: '',
      publishedAt: '',
      tags: ['AI算力', '人形机器人'],
      body: '事件：公司发布业绩预告。\n\n正文第二段。',
    });
    expect(reports[1].title).toBe('短剧出海打开增长空间');
  });

  it('removes a lone markdown code fence from imported article content', () => {
    const parser = new FinanceReportParser();
    const reports = parser.parse(`================================================================================
【报道 1】
================================================================================
标题：存在孤立围栏的文章
正文：
①第一条摘要。
②第二条摘要。
\`\`\`

正文第一段。

正文第二段。
`);

    expect(reports[0].body).toBe(
      '①第一条摘要。\n\n②第二条摘要。\n\n正文第一段。\n\n正文第二段。',
    );
  });

  it('preserves paired markdown code fences', () => {
    const parser = new FinanceReportParser();
    const reports = parser.parse(`================================================================================
【报道 1】
================================================================================
标题：包含正常代码块的文章
正文：
代码示例：
\`\`\`js
const value = 1;
\`\`\`
`);

    expect(reports[0].body).toBe(
      '代码示例：\n\n```js\n\nconst value = 1;\n\n```',
    );
  });

});
