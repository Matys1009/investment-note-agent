# AI 投资笔记助手 POC · 技术方案总览

本文档用于 POC 评审，概述「采集 → 生成 → 入库 → 检索 → 问答」完整闭环的技术方案，涵盖架构设计、切分与召回策略、核心数据流、数据模型、接口设计及实施计划。

## 1. 项目定位

| 维度 | 说明 |
|------|------|
| **形态** | 本地 H5 Demo，单用户，无登录、无鉴权、无多用户隔离 |
| **目标** | 验证个人投资知识从采集、沉淀到检索、分析的完整链路 |
| **重点** | ASR 实时转写 / AI 润色 / RAG 问答 / Skill 视角 |
| **数据规模** | 预置约 2000 条财经笔记 + 用户自建笔记 |
| **移动端** | 375px 基准，单次录音 ≤ 1 小时 |
| **非目标** | 高并发、SLA、量化指标验收、完整后台、用户间共享、生产级持久化 |

---

## 2. 总体架构

![业务架构图](./diagrams/业务架构图.png)

### 2.1 分层职责

| 层 | 职责 |
|----|------|
| **前端层** | H5 页面交互：笔记列表/编辑/搜索、语音录入、AI 问答、引用跳转、WebSocket/SSE 展示。 |
| **后台服务层** | Node.js BFF（NestJS）：API 路由、业务编排、用户/会话/笔记/Skill 管理、ASR WebSocket 适配、RAG、笔记润色。 |
| **能力层** | 外部 AI 能力接入：LLM 生成/规划/问答、Embedding 向量化、sqlite-vec 向量召回、SQLite FTS5 关键词检索、云 ASR WebSocket 实时转写。 |
| **基础设施层** | 数据与配置持久化：SQLite 结构化数据与索引、本地文件系统存储音频/导入文件/Skill 文件、配置管理。 |

---

## 3. 技术栈总览

| 层级 | 选型 | 作用 |
|------|------|------|
| 开发语言 | TypeScript | 前后端、DTO、数据库模型共享类型 |
| 前端 | React + Vite + TypeScript | H5 Demo、实时转写、SSE/WebSocket、Markdown 编辑 |
| 后端 | Node.js + NestJS + ws | BFF、API、业务编排、SSE、ASR WebSocket |
| 数据库 | SQLite | 结构化数据、会话、搜索历史、Skill、ASR session |
| 关键词检索 | SQLite FTS5 / BM25 | 标题、标签、正文全文检索 |
| 向量检索 | sqlite-vec | chunk 向量与语义近邻检索 |
| 文件存储 | 本地文件系统 | 音频、导入原文、Skill 文件，SQLite 只存路径 |
| Embedding | Qwen3-Embedding-4B | 文本与 Query 向量化 |
| Reranker | Qwen3-Reranker-4B | 候选 chunk 精排 |
| LLM | GPT-5.5 / OpenAI API（默认），DeepSeek-V4-Pro（降级） | 润色、查询规划、RAG 问答 |
| ASR | 阿里云实时 ASR（paraformer-realtime-v2） | 实时语音识别，支持金融热词表 |
| 实时通信 | HTTP / SSE / WebSocket | 前端与 BFF 交互 |

### 3.1 选型理由

- **TypeScript 全栈**：降低 POC 维护成本，前后端类型一致。
- **React + Vite**：实时转写、流式生成、RAG 问答、Markdown 编辑生态成熟。
- **NestJS**：模块边界清晰，便于快速搭建 BFF、WebSocket、SSE、文件上传和云服务调用。
- **SQLite + FTS5 + sqlite-vec**：单库完成结构化数据、关键词检索和向量检索，降低部署复杂度；生产化可迁移至 PostgreSQL/pgvector。
- **本地文件系统**：大对象存本地，SQLite 只存路径和元数据，避免数据库膨胀。
- **Qwen3-Embedding-4B / Qwen3-Reranker-4B**：中文金融语义理解与排序更优，与通义生态一致；资源不足时可降级。
- **GPT-5.5 / OpenAI API**：生成质量、指令遵循和幻觉控制在金融问答场景更优；公司已有接入。合规/成本/网络受限时降级到 DeepSeek-V4-Pro。
- **阿里云实时 ASR（paraformer-realtime-v2）**：声网 Shanghai 评测末字延迟 P95 476.20 ms、WER 3.41%，实时体验、准确率和成本综合最优，支持金融热词表。

各组件详细评测数据与对比见第 10 节。

---

## 4. 核心技术方案

### 4.1 切分策略

#### 语音/文本笔记

![笔记切分策略图](./diagrams/笔记切分策略图.png)

- **CHUNK_MAX**：500 中文字
- **OVERLAP**：50 中文字
- 长度 ≤ CHUNK_MAX → 整篇 1 个 chunk。
- 长度超长 → 按 `#` / `##` / `###` 递归切分 → 段落/语义断句 → 滑窗切分保留 overlap。

#### 财经长文（导入内容）

![长文切分策略图](./diagrams/长文切分策略图.png)

- **BASE_MAX**：800 中文字
- **BASE_OVERLAP**：100 中文字
- **MERGED_MAX**：1000 中文字
- **TOPIC_LEN**：50 中文字
- 先按标题/章节/段落基础分段，每个基础段由 LLM 生成 `topic` 与 `keywords`。
- `topic` 用于 Embedding 计算语义相似度，`keywords` 用于计算关键词重叠。
- 以 5 个相邻段为滑动窗口，综合 `topic_score = 0.7 × semantic + 0.3 × keyword` 判断是否聚类融合。
- 支持桥接小段：当片段 1 与片段 3 主题相近，但片段 2 弱相关时，融合片段 1 和片段 3，不把片段 2 带入；图片/表格在基础分段阶段已跟随前文处理。
- 融合后若超过 1000 字，则依次按标题、段落、字数进行语义回切。

### 4.2 混合召回与重排

![检索RAG流程图](./diagrams/检索RAG流程图.png)

**流程说明**：

- `RetrievalService.Retrieve(question, scope)` 接收问题与检索范围。
- 若前端指定 scope，作为硬边界，`retrieval_query` 置空；否则由 LLM 查询规划提取 `title/time/tags` 并生成 `retrieval_query`。
- 结构化过滤得到候选 `note_id` 后，并行执行：
  - **BM25 关键词召回**：SQLite FTS5 召回 Top 30。
  - **向量语义召回**：`retrieval_query` 非空时生成向量并在 sqlite-vec 中召回 Top 50；为空则跳过。
- RRF：`score = Σ 1 / (k + rank_i)`（k=60）融合两个召回列表并去重，对相邻 chunk 补全上下文。
- Qwen3-Reranker-4B 精排输出 Top 5-8 证据片段。
- 按 `note_id` 聚合，生成引用编号 `[1]` / `[1-1]`，返回 `ChunkHit[]`。

### 4.3 引用与跳转

- 回答内联 `[1]`、`[1-2]`；参考笔记列表按 note 聚合。
- 点击引用 → `/notes/:note_id?chunk=2` → 读取 `char_start/char_end` → 高亮定位；失败则回退顶部。

### 4.4 检索范围决策

![检索范围决策流程图](./diagrams/检索范围决策流程图.png)

**决策逻辑**：

- 前端指定 scope → 硬边界，跳过查询规划，`retrieval_query` 置空。
- 前端未指定 scope → LLM 查询规划提取 `similar_title` / `created_at` / `tags` / `retrieval_query`。
- `retrieval_query` 非空 → 走 BM25 + 向量混合召回；为空 → 仅走 BM25 关键词召回，用结构化候选。

### 4.5 Skill 注入

```typescript
Skill = { id, name, description, prompt, is_builtin }
· 内置 Skill：全局共享，如「巴菲特/芒格价值投资视角」
· 用户自建 Skill：存 storage/skills/<skillId>.md
· 不支持脚本/外部工具/API 调用
· 同一轮仅使用一个 Skill，前端显式选择或取消
```

注入流程：前端传 `skill_id` → ChatService 读取 prompt → 拼入 QA prompt → LLM 流式输出 → SSE meta 回传 skill 名。

---

## 5. 核心数据流

### 5.1 文本笔记数据流

![文本笔记时序图](./diagrams/文本笔记时序图.png)

**关键步骤**：

1. 用户在前端输入标题、标签、正文，可选择 AI 润色后点击保存。
2. `POST /notes` 提交到 BFF，携带 `polish=true/false`。
3. 若选择 AI 润色，BFF 调用 LLM 生成/优化标题、标签、正文；否则直接使用用户输入。
4. BFF 写 SQLite `notes` / `note_chunks` 元数据，并更新 SQLite FTS5 关键词索引。
5. `ChunkService.Split` 按策略切分：
   - `source_type == user`：≤500 字整篇，超长递归语义分段。
   - `source_type == imported`：800 字基础分段 + 主题增强融合 ≤1000 字。
6. 调用 Qwen3-Embedding-4B 生成每个 chunk 的向量。
7. 写入 `note_chunks` / `vec_chunks`（同 `note_id` 旧记录先清理）。
8. 返回保存成功。

### 5.2 语音笔记数据流

![语音笔记时序图](./diagrams/语音笔记时序图.png)

**关键步骤**：

1. 用户点击开始录音，前端 `POST /asr/session` 创建 session。
2. 通过 `WS /asr/stream/:id` 建立 WebSocket，前端分片上传音频。
3. BFF 按阿里云协议转发给 ASR，ASR 返回 partial/final 文本，BFF 回推前端实时展示。
4. 用户停止录音，BFF 保存音频到本地文件系统，保存 DRAFT 笔记（音频路径 + 转写原文）。
5. 调用 LLM 润色，生成标题、标签、AI 润色正文。
6. 更新为 ACTIVE，写入 SQLite + FTS5 + sqlite-vec。
7. 失败保留 DRAFT，可重试，无需重新录音。

**状态机**：`DRAFT` → `POLISHING` → `ACTIVE` / `FAILED`

### 5.3 RAG 问答数据流

![RAG 问答时序图](./diagrams/rag时序图.png)

**关键步骤**：

1. 用户输入问题，可选 Skill/检索范围，`POST /chat/messages`。
2. **查询规划**：前端指定 scope → 硬边界，跳过规划；未指定 → LLM 提取 `similar_title` / `created_at` / `tags` / `retrieval_query`。
3. **结构化过滤**：按条件过滤候选 `note_id`。
4. **混合召回**：
   - SQLite FTS5/BM25 Top 30。
   - `retrieval_query` 非空 → Qwen3-Embedding-4B + sqlite-vec Top 50；为空则跳过语义召回。
5. **RRF 融合**（k=60），候选去重，相邻 chunk 上下文补全。
6. **Qwen3-Reranker-4B** 输出 Top 5-8 证据片段。
7. 按 `note_id` 聚合，生成引用编号 `[1]` / `[1-1]`。
8. 组装 prompt（question + history + skill + chunks），LLM SSE 流式生成回答。
9. 落库 `chat_messages`。

### 5.4 外部长文导入链路

```text
遍历 .txt
→ 读取原始文本
→ （可选）LLM 润色 → title/tags/content
→ source_type=imported, source_name=文件名/来源
→ 写 SQLite + 本地文件系统
→ 更新 FTS5
→ ChunkService.Split + Embed + sqlite-vec
→ 失败记录日志，可单独重试
```

### 5.5 关键词搜索链路

```text
GET /search/keyword?q=...
→ SQLite FTS5 MATCH（title/tags/content_markdown）
→ 仅 ACTIVE 笔记
→ 按更新时间倒序
→ 写搜索历史
```

---

## 6. 数据模型与 API 设计

### 6.1 API 设计

```text
笔记
  GET    /notes?cursor=&limit=&status=
  GET    /notes/:id
  POST   /notes
  PUT    /notes/:id
  DELETE /notes/:id
  POST   /notes/:id/retry-polish    # 语音 DRAFT/FAILED 重试

语音
  POST   /asr/session
  WS     /asr/stream/:sessionId

搜索
  GET    /search/keyword?q=
  POST   /search/semantic
  GET    /search/history
  DELETE /search/history/:id

问答
  POST   /chat/messages             # SSE
  GET    /chat/sessions
  GET    /chat/sessions/:id/messages

Skill
  GET    /skills
  POST   /skills
  PUT    /skills/:id
  DELETE /skills/:id

导入
  POST   /admin/import-notes
```

### 6.2 Note 状态机

```typescript
type NoteStatus = 'draft' | 'polishing' | 'active' | 'failed';
// draft      仅录音+转写
// polishing  润色中
// active     可召回、可搜索
// failed     润色/入库失败，可重试
```

### 6.3 Note 模型

```typescript
interface Note {
  ID: string;
  NoteType: 'text' | 'voice';
  Status: NoteStatus;
  Title: string;
  Tags: string[];
  ContentMarkdown: string;
  SourceType: 'user' | 'imported';
  SourceName: string;
  PublishedAt: string;
  AudioPath: string;
  Transcript: string; // 仅语音笔记，不入搜索/向量索引
  CreatedAt: string;
  UpdatedAt: string;
}
```

### 6.4 SQLite 表结构

```sql
notes(id, note_type, source_type, source_name, status, title, tags, content_markdown,
      audio_path, transcript, published_at, created_at, updated_at)
note_chunks(id, note_id, chunk_index, char_start, char_end, content_preview, created_at)
note_fts(title, tags, content_markdown, content='notes', content_rowid='rowid')
vec_chunks(chunk_id PRIMARY KEY, embedding FLOAT[EMBEDDING_DIM])
search_history(id, query, kind, created_at)
chat_sessions(id, title, created_at, updated_at)
chat_messages(id, session_id, role, content, skill_id, citations, created_at)
asr_sessions(id, note_id, status, transcript, created_at, updated_at)
skills(id, name, description, prompt, is_builtin, created_at)
```

### 6.5 关键不变量

- `note_chunks.char_start/end` 与 `content_markdown` 严格对应，编辑后重建。
- 语音 `transcript` 永不进入 sqlite-vec 和 FTS5。
- 仅 `status == active` 的笔记进入 FTS5 / sqlite-vec。
- 删除笔记级联清理 sqlite-vec、FTS5、SQLite、本地文件系统。
- SQLite + 本地文件系统 = 真相源；sqlite-vec / FTS5 = 派生索引，可重建。

---

## 7. 测试与验收

### 7.1 核心功能验收指标

| 编号 | 验收项 | 量化标准 |
| --- | --- | --- |
| A1 | 投资笔记入口与首页 | 首页展示笔记总数、列表、录入、搜索、AI 投资助手入口 |
| A2 | 文本笔记创建 | 保存后列表、详情、关键词/语义搜索、问答均可访问 |
| A3 | 文本笔记编辑 | 编辑后只召回新内容，不召回旧内容 |
| A4 | 文本笔记删除 | 删除后列表、搜索、问答均不可再召回 |
| A5 | 外部内容导入 | 至少导入 2000 条财经文本内容为笔记 |
| A6 | 语音录入 | 3-5 条语音样例完成录音、ASR、润色、保存 |
| A7 | 录音时长限制 | 单次录音最长 1 小时，前后端阻止继续录入 |
| A8 | 语音笔记入库 | 仅标题/标签/润色正文进入搜索，原始转写不参与 |
| A9 | 知识库问答引用 | 回答含 `[1]` / `[1-2]`，参考笔记按笔记聚合 |
| A10 | 冲突处理 | 召回资料观点冲突时，分别引用来源 |
| A11 | 检索范围 | 支持指定笔记、相似标题、创建时间、标签过滤 |
| A12 | 查询规划 | 未设置范围时，提取 title/time/tags/retrieval_query |
| A13 | 空语义主题处理 | retrieval_query 为空时跳过语义 Top-K |
| A14 | 笔记搜索 | 标题、正文、标签关键词模糊搜索实时返回 |
| A15 | Skill | 至少 1 个内置「巴菲特/芒格价值投资视角」Skill |
| A16 | Markdown | 标题、列表、加粗、引用、链接可编辑和渲染 |
| A17 | 多轮问答 | 同一会话支持连续多轮提问 |

### 7.2 测试数据准备

| 数据 | 数量 | 用途 |
|------|------|------|
| 财经文本笔记 | 约 2000 条 | 列表、搜索、RAG 功能验证 |
| QA 测试集 | 20–50 组 | RAG 回答和引用观察 |
| 语义搜索样例 | 至少 3 组 | 语义召回验证 |
| 冲突样例 | 至少 2 组 | 冲突回答验证 |
| 语音样例 | 3–5 条 | ASR 与语音笔记验证 |
| Markdown 样例 | 至少 5 条 | 编辑和渲染验证 |
| 长文样例 | 至少 3 条 | chunk、引用定位验证 |

---

## 8. 实施计划与阶段

### 8.1 实施阶段

| 阶段 | 目标 |
|------|------|
| 0 脚手架 + spike | 初始化工程；Qwen3-Embedding-4B / Qwen3-Reranker-4B / GPT-5.5 / 阿里云 ASR 最小联调 |
| 1 数据底座 | SQLite / FTS5 / sqlite-vec / 本地文件系统 Store 层打通 |
| 2 文本笔记 | CRUD + 可选 LLM 润色 + ChunkService + sqlite-vec 入库 |
| 3 搜索 | FTS5/BM25 + 向量 + RRF（k=60）+ 搜索历史 |
| 4 语音笔记 | 阿里云 ASR 流 + DRAFT + LLM 润色 + 音频回放 |
| 5 RAG 问答 | 查询规划 + RetrievalService + Reranker + LLM SSE + 引用跳转 |
| 6 Skill | 内置 + 自建 Skill，prompt 注入 |
| 7 导入工具 | 批量 .txt 导入，可选 LLM 润色 |
| 8 打磨 | 失败重试、降级、一致性校验、上下文压缩 |

### 8.2 进度计划（两周）

**第 1 周：底座、笔记、导入、搜索与关键 AI 链路**

- 搭建 React + Vite 前端和 NestJS 后端工程。
- 打通 SQLite、FTS5、sqlite-vec、本地文件系统、Qwen3-Embedding-4B、Qwen3-Reranker-4B、GPT-5.5/DeepSeek、阿里云 ASR 的最小连通性验证。
- 完成文本笔记 CRUD、可选 LLM 润色、ChunkService、向量入库、FTS5 关键词索引、语义搜索 API。
- 完成外部 `.txt` 导入工具，导入约 2000 条测试笔记。
- 完成前端首页、文本编辑页、详情页、搜索页基础功能。

**第 2 周：语音笔记、RAG 问答、检索范围、Skill 与联调验收**

- 完成 `POST /asr/session` 和 `WS /asr/stream/:sessionId`，实现录音、转写、润色、入库。
- 完成查询规划、检索范围硬边界、`retrieval_query` 为空跳过语义召回。
- 完成 RAG 问答 SSE、引用编号、参考笔记列表、长文片段引用定位。
- 完成内置「巴菲特/芒格价值投资视角」Skill。
- 完成多轮会话、QA 测试集、边界用例验证和演示脚本。

---

## 9. 目录结构

```text
investment-note/
├─ docs/                      PRD / 架构 / prompt
├─ server/                    NestJS BFF
│   ├─ src/api/               controller / route
│   ├─ src/service/           note / asr / polish / retrieval / chat / search / skill
│   ├─ src/ai/                gateway: LLM / Embedding / Reranker / 阿里云 ASR
│   ├─ src/store/             sqlite / sqlite-vec / fts / files
│   ├─ src/prompt/            prompt 模板 + 内置 Skill
│   ├─ src/model/             类型定义
│   └─ src/config/
├─ web/                       React + Vite H5
│   ├─ src/pages/
│   ├─ src/components/
│   ├─ src/services/
│   └─ src/store/
└─ scripts/import-notes/      批量导入脚本
```

## 10. 技术选型详细理由

### 10.1 ASR 选型：阿里云 paraformer-realtime-v2

数据取自 2026-06-29 声网 AI 评测平台 Shanghai 区域 ASR 榜单。

| 厂商/模型 | 最低 WER | 末字延迟 P95 | 价格 | 流式转写 | 上下文反向纠错 | 效果干预手段 | 结论 |
| --- | ---: | ---: | --- | :---: | :---: | --- | --- |
| 腾讯云 / tencent-asr | 2.76% | 688.50 ms | CNY 3.2/小时 | 是 | 需确认 | 热词、自定义语言模型 | WER 最低，但延迟比阿里云高约 212 ms，不满足实时优先目标。 |
| **阿里云 / paraformer-realtime-v2** | **3.41%** | **476.20 ms** | **CNY 0.228/小时** | **是** | **是** | **热词表、自学习模型、语言模型定制** | **综合最优：低延迟、低 WER、低成本，推荐选型。** |
| 凤鸣 / fengming-asr | 3.688% | 2438.21 ms | CNY 4.62/小时 | 是 | 需确认 | 热词 | 延迟过高，不适合实时展示。 |
| 科大讯飞普通版 / xfyun-asr | 4.01% | 533.05 ms | CNY 4.95/小时 | 是 | 是 | 热词、个性化识别、自学习 | 准确率可用，延迟和成本均弱于阿里云。 |
| Azure 世纪互联 / azure-asr-sjhl | 4.01% | 769.20 ms | CNY 3/小时 | 是 | 需确认 | 自定义模型、Phrase list | 延迟较高且波动大。 |
| 科大讯飞大模型 / xfyun-bigmodel-asr | 4.64% | 757.30 ms | CNY 4.95/小时 | 是 | 是 | 热词、大模型后处理 | 准确率和延迟均不占优。 |
| 火山引擎大模型 / volc.bigasr.sauc.duration | 4.72% | 480.00 ms | CNY 4.5/小时 | 是 | 是 | 热词、大模型增强 | 延迟接近阿里云，但 WER 高 1.31 个百分点，成本更高。 |
| 火山引擎 / volcengine-asr | 5.16% | 773.00 ms | CNY 3.5/小时 | 是 | 需确认 | 热词、自学习 | 准确率和延迟均弱于阿里云。 |

支持**上下文反向纠错**：`enable_intermediate_result` + `enable_semantic_sentence_detection` 开启语义断句，支持整句结束的时候反向纠错。

**结论**：阿里云实时 ASR 在延迟、准确率、成本三个维度综合最优，且支持金融热词表。

### 10.2 Embedding / Reranker 选型

| 模型 | 参数量 | 上下文 | 中文金融适配 | 部署 | POC 适配度 |
|------|--------|--------|--------------|------|-----------|
| Qwen3-Embedding-4B | 4B | 长文本 | 强，与 Qwen 生态一致 | 本地/API | 高 |
| Qwen3-Embedding-0.6B | 0.6B | 弱于 4B | 较好 | 轻量 | 中高 |
| BAAI/bge-m3 | 568M | 8192 token | 稳定 | 本地成熟 | 高 |
| Jina Embeddings v3 | 570M | 长上下文 | 可用 | API/本地 | 中 |
| Cohere Embed v3 | - | 企业检索成熟 | 非中文金融优先 | API | 中低 |

**结论**：向量模型首选 **Qwen3-Embedding-4B**，中文金融语义、长文本、与 Qwen3-Reranker 同生态；Reranker 首选 **Qwen3-Reranker-4B**，资源不足时降级 bge-reranker-v2-m3。

### 10.3 LLM 生成选型

| 模型 | 上下文 | 中文金融 | RAG 适配 | 企业接入 | 适配度 |
|------|--------|----------|----------|----------|--------|
| GPT-5.5 / OpenAI | 长上下文，多资料综合强 | 强 | 成熟，引用约束和指令遵循好 | 境外 API，数据出境需评估 | 高 |
| DeepSeek-V4-Pro | 长上下文，推理和数学/代码强 | 强，长文总结好 | 可用，引用约束需实测 | 国内 API | 高 |
| DeepSeek-V4-Flash | 长上下文，轻量版 | 可用 | 可用 | 国内 API | 中 |
| GLM-5.2 | 长上下文，工具调用/Agent 好 | 可用 | 可用，结构化输出稳定 | 国内企业服务成熟 | 中高 |
| Kimi-2.7 | 长上下文和长文阅读核心优势 | 中文长文总结强 | 适合长文阅读和会议纪要摘要 | API 成熟 | 中高 |

**结论**：默认 **GPT-5.5 / OpenAI API**（SuperCLUE 2026-05 总榜第二 74.27，幻觉控制 87.26，指令遵循最强）；合规/成本/网络受限时降级 **DeepSeek-V4-Pro**（国内第一 70.48）。

参考链接：

- 声网 AI 评测平台：https://www.shengwang.cn/duihua/benchmark/overview
- 科大讯飞实时语音转写：https://www.xfyun.cn/services/rt_asr
- 阿里云智能语音交互：https://help.aliyun.com/zh/isi/
- 腾讯云语音识别：https://cloud.tencent.com/document/product/1093
- SuperCLUE 中文大模型测评基准：https://www.superclueai.com/homepage
- Qwen3 Embedding：https://qwenlm.github.io/blog/qwen3-embedding/
- BAAI bge-m3：https://huggingface.co/BAAI/bge-m3
- Qwen3：https://qwenlm.github.io/blog/qwen3/
- DeepSeek API 新闻与模型文档：https://api-docs.deepseek.com/news/
- Kimi K2：https://moonshotai.github.io/Kimi-K2/
- GLM-4.5：https://z.ai/blog/glm-4.5
- sqlite-vec：https://github.com/asg017/sqlite-vec
- SQLite FTS5：https://sqlite.org/fts5.html
- SQLite Datatypes / Date and Time / BLOB：https://sqlite.org/datatype3.html
- SQLite In-Memory Databases：https://sqlite.org/inmemorydb.html
---