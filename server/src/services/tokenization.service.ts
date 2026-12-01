import { Injectable } from '@nestjs/common';
import { Jieba } from '@node-rs/jieba';
import { dict } from '@node-rs/jieba/dict';

const DOMAIN_TERMS = [
  'AI',
  'A股',
  '港股',
  '美股',
  '大模型',
  '算力',
  '半导体',
  '机器人',
  '创新药',
  '新能源',
  '光伏',
  '储能',
  '消费电子',
  'DeepSeek',
  'MiniMax',
  '智谱',
  '英伟达',
  '台积电',
  '寒武纪',
  '中芯国际',
];

// 这些词主要承担语法、时态或提问语气，不表达可区分的检索主题。
// 同一套过滤同时用于建索引和生成查询；已有索引无需立即重建，查询侧过滤会立刻生效。
const FTS_STOP_WORDS = new Set([
  '的',
  '了',
  '着',
  '过',
  '是',
  '在',
  '把',
  '被',
  '对',
  '从',
  '到',
  '和',
  '与',
  '及',
  '或',
  '还是',
  '是否',
  '应该',
  '可以',
  '能够',
  '能',
  '会',
  '要',
  '继续',
  '当前',
  '目前',
  '现在',
  '一下',
  '请',
  '帮',
  '我',
  '我们',
  '你',
  '你们',
  '什么',
  '怎么',
  '如何',
  '为什么',
  '吗',
  '呢',
  '吧',
  '机会',
]);

@Injectable()
export class TokenizationService {
  private readonly jieba = Jieba.withDict(dict);

  tokenizeForFts(text: string): string {
    return this.tokensForFts(text).join(' ');
  }

  buildFtsOrQuery(text: string): string {
    const tokens = this.tokensForFts(text)
      .map((token) => this.escapeFtsToken(token))
      .filter(Boolean);

    return tokens.join(' OR ');
  }

  private tokensForFts(text: string): string[] {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized) return [];

    const tokens = [
      ...this.extractDomainTerms(normalized),
      ...this.jieba.cutForSearch(normalized, true),
    ];

    const seen = new Set<string>();
    const result: string[] = [];
    for (const token of tokens) {
      const cleaned = token.trim();
      if (
        !cleaned
        || /^\p{P}+$/u.test(cleaned)
        || FTS_STOP_WORDS.has(cleaned.toLocaleLowerCase())
      ) {
        continue;
      }

      const key = cleaned.toLocaleLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(cleaned);
    }

    return result;
  }

  private extractDomainTerms(text: string): string[] {
    const lowerText = text.toLocaleLowerCase();
    return DOMAIN_TERMS.filter((term) => lowerText.includes(term.toLocaleLowerCase()));
  }

  private escapeFtsToken(token: string): string {
    const escaped = token.replace(/"/g, '""').trim();
    return escaped ? `"${escaped}"` : '';
  }
}
