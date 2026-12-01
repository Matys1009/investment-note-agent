# RAG 关键配置说明

本文只记录当前源码实际使用的 RAG 配置和关键固定参数。API Key 不写入文档。

## 1. 配置生效方式

- 默认配置：`etc/config.json`；测试配置：`etc/config.test.json`。
- 启动时读取 `CONFIG_PATH` 指定的 JSON（未设置时使用默认配置），配置会缓存。
- 直接修改 JSON 后需重启服务；通过系统配置接口/页面保存时会立即更新运行时配置并持久化。
- `ai.embedding.dimensions` 标记为需重启；修改模型或维度后还要重建向量索引。

## 2. 当前关键配置

以下“当前值”来自 `etc/config.json`。

### 2.1 LLM

`ai.llms` 按用途配置且每种用途只能有一项：

| purpose | 当前模型 | timeoutMs | 用途 |
| --- | --- | ---: | --- |
| `generation` | `deepseek-v4-flash` | 600000 | RAG 最终回答 |
| `query-planning` | `deepseek-v4-flash` | 120000 | 提取过滤条件和 `retrieval_query` |
| `evaluation` | `deepseek-v4-flash` | 120000 | 评测，不参与普通问答 |

查询规划固定使用 `maxTokens=1000`、`temperature=0.1`；失败时使用原始问题作为召回词。最终回答普通模式使用 `maxTokens=8000`、`temperature=0.7`，深度思考模式使用 `maxTokens=64000`（思考预算最多 `32000`）。回答只带最近 8 条历史消息。

### 2.2 Embedding

| 配置路径 | 当前值 | 作用 |
| --- | ---: | --- |
| `ai.embedding.model` | `text-embedding-v4` | 文档、查询和历史会话向量模型 |
| `ai.embedding.timeoutMs` | `60000` | 单次 API 超时（毫秒） |
| `ai.embedding.batchSize` | `10` | 建索引时的批大小 |
| `ai.embedding.dimensions` | `2048` | 向量维度及 sqlite-vec 表维度 |

代码内部单次 Embedding 请求最多 10 条，`batchSize` 调大也不会超过此上限。

### 2.3 Reranker

| 配置路径 | 当前值 | 作用 |
| --- | ---: | --- |
| `ai.reranker.model` | `qwen3-rerank` | 候选片段精排模型 |
| `ai.reranker.timeoutMs` | `60000` | 精排 API 超时（毫秒） |
| `ai.reranker.topN` | `10` | 精排返回上限 |
| `ai.reranker.minNoteRelevanceScore` | `0.3` | 笔记最高片段低于该值时整篇剔除 |
| `ai.reranker.minChunkRelevanceScore` | `0.2` | 片段低于该值时剔除 |

笔记 RAG 的精排请求失败会使本次 RAG 失败；历史会话 RAG 失败会退回融合候选。

### 2.4 笔记召回（`retrieval`）

| 配置 | 当前值 | 作用 |
| --- | ---: | --- |
| `maxVectorDistance` | `1` | 向量距离上限，越小越严格；不填表示不限制 |
| `keywordTopK` / `vectorTopK` | `30` / `30` | BM25 / 向量初始召回数 |
| `fusionTopK` | `30` | RRF 融合后候选数 |
| `maxChunksPerNote` | `3` | 单篇笔记进入扩展和精排的片段上限 |
| `finalTopK` | `10` | 最终注入回答上下文的片段数 |
| `rrfK` | `60` | RRF 常数 |
| `candidateNoteLimit` | `500` | 结构化过滤前最多读取的 active 笔记数 |

实际链路：结构化过滤 → BM25/向量召回 → RRF → 单篇片段限制 → 前后各扩展 1 个邻居 → Reranker → `finalTopK`。

### 2.5 历史会话召回（`chatArchiveRetrieval`）

当前值：`maxVectorDistance=1`、`rerankEnabled=true`、`minTopicRelevanceScore=0.35`、关键词/主题向量/摘要向量均为 `30`、`fusionTopK=30`、`finalTopK=10`、`rrfK=60`、`candidateTopicLimit=500`、默认回溯 `7` 天。

## 3. 代码内固定参数

- 用户文本/语音笔记：`chunkSize=500`、`overlap=50`；导入财经笔记：`1000/100`。按 JavaScript 字符数计算，并优先按标题、段落和句子切分。
- FTS5 使用 Jieba `cutForSearch`，查询词按 `OR` 连接；金融领域词表在 `tokenization.service.ts` 中硬编码。
- 向量索引不可用时仍可使用 BM25；向量召回失败会继续走 BM25。
- 显式传入 `noteIds` 且未开启 scope 内搜索时，笔记直接整篇注入，不走笔记召回和精排。

## 4. 调优顺序

优先调整：

1. `maxVectorDistance`：控制向量结果相关性。
2. `keywordTopK`、`vectorTopK`、`fusionTopK`、`finalTopK`：平衡召回率、延迟和上下文长度。
3. `ai.reranker` 两个阈值和 `topN`：控制精排后的有效内容。
4. Embedding 模型/维度和切块参数：变更后必须重建索引；维度必须与 sqlite-vec 表一致。

主要实现：`server/src/services/rag.service.ts`、`server/src/services/chunking.service.ts`、`server/src/ai/embedding.service.ts`、`server/src/ai/reranker.service.ts`。
