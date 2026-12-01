# AI 投资笔记助手 POC V2 · 技术方案设计

## 1. 需求背景及内容

- 在一期笔记管理与知识库问答能力上，新增用户记忆、笔记活动记录和投资研究专题能力。
- 建立 User Profile，支持记忆的实时提取、周期整理、上下文注入及用户手动管理。
- 保存并按需召回 Chat Archive，支持跨会话回顾、指代理解和复盘。
- 记录笔记新建、编辑、删除事件，通过概览、热力图、日历和时间线展示笔记活动。
- 支持按一个或多个标签创建研究专题，动态聚合符合标签条件的笔记，提供研究专题问答能力。

## 2. 系统架构

### 2.1 总体架构

![业务架构图](./diagrams/业务架构图.png)

### 2.2 记忆架构

![记忆架构图](./diagrams/记忆架构图.png)

## 3. 用户记忆技术方案

系统维护两类用户记忆：**温记忆（User Profile）** 每轮注入主模型，**冷记忆（Chat Archive）** 仅在用户明确回顾历史对话时按需召回。个人笔记知识库（笔记内容 + 操作事件）作为独立数据源，不属于用户记忆体系。

### 3.1 记忆流程

![AI投资笔记助手问答流程图](./业务流程图/AI投资笔记助手问答-总流程图.png)

**① 实时记忆提取（与主回答并行）**

用户发送 Query 后，主回答与 Memory Extractor 并行执行。Extractor 以当前 Query 为唯一触发依据，最近 5 轮仅用于指代消解，并结合现有 Memory Items 生成新增、更新或删除操作。

操作进入记忆操作异步队列，由 Memory Service 串行校验并事务写入，同时处理版本冲突和幂等去重；成功后更新 Profile 版本并通知前端，失败不影响主回答。

**② Chat Archive 历史会话召回**

查询规划模型从用户 Query 中判断是否存在跨会话回顾意图。当用户提及"聊过、讨论过、上次那个"时，触发三路召回（SessionTopic 向量 + 关键词 + SessionTopicSummary 向量），RRF 融合取 top10，以 `<chat_archive>` 注入主模型。无明确时间时默认检索最近 7 天。

**③ 会话结束后处理与周期整理**

会话结束后异步执行：每轮 Q&A 写入 SessionTopic（向量 + 全文索引），LLM 总结会话摘要写入 SessionTopicSummary。每累计 20 轮触发 Memory Summarizer，合并重复记忆、修正旧记忆、补充遗漏的稳定偏好。

**④ 定时记忆整理**

系统定时调用 LLM 基于当天会话内容总结和更新 User Profile，作为周期整理（每 20 轮）之外的补充机制，确保记忆在低频对话场景下也能保持更新。

**⑤ 用户手动管理**

用户通过记忆管理模块查看、新增、修改、删除 Memory Item，或关闭/重新开启 User Profile。手动操作直连 Memory Service，关闭后停止 Extractor、Summarizer 和 Profile 注入。

### 3.2 记忆数据模型

#### System Prompt、skill、当前会话（热记忆）

```
System {
  system: string (system prompt + <skill>skill prompt</skill>)
}

Message {
  role: "user" | "assistant"
  content: string
}
```

#### User Profile（温记忆）

```
MemoryItem {
  memory_id: string          // 唯一标识
  category: enum             // 固定 5 类
  content: string            // 自由文本，脱离上下文可独立理解
  status: "active" | "deleted"
  origin: "realtime_extractor" | "summarizer" | "user_manual"
  created_at: string
  updated_at: string
}
```

固定 Category：

| Category | 保存内容 | 示例 |
|---|---|---|
| `response_preference` | 回答长度、结构、表达方式 | 回答简洁，突出重点 |
| `analysis_preference` | 投资分析框架、顺序、关注指标 | 分析股票时先讲风险，再讲结论 |
| `long_term_interest` | 长期关注的市场、行业、公司 | 长期关注创新药出海 |
| `current_goal` | 持续推进的研究目标或任务 | 正在建立公司估值模板 |
| `user_boundary` | 用户要求系统遵守的边界 | 不要记住我的持仓和成本价 |

#### Chat Archive（冷记忆）

```
SessionTopic {
  id: string
  session_id: string         // 所属会话
  content: string            // 主题单元
  summary_text: string       // 主题摘要
  created_at: string
}
```

检索召回：查询规划输出 `chat_archive` 计划（时间范围 + retrieval_query）→ 三路召回（`SessionTopic` 向量 + `SessionTopic` 关键词 + `SessionTopicSummary` 向量）→ RRF 融合 → top10。
路由规则：用户提到"聊过、讨论过、上次那个"时触发 Chat Archive 检索。空结果或低相关时不强行回答。

### 3.3 上下文组装

每轮问答按以下顺序组装上下文：

```text
[System Prompt]              ← 内置提示词
[Skill Prompt]               ← 按用户选择的 skillId 加载
<user_profile>               ← T1 温记忆：Memory Items 按 Category 拼接为可读文本
<chat_archive>               ← T2 冷记忆：仅用户明确回顾历史对话时注入
<knowledge_base_notes>       ← 笔记 RAG 检索结果（含引用编号）
<conversation_history>       ← 当前会话历史（最近 N 轮）
[用户当前 Query]
```

### 3.4 Token 窗口管理

上下文不足时按以下顺序压缩：

1. **智能压缩**：LLM 总结当前会话关键信息，压缩摘要存入 Chat Archive 供后续检索复用
2. **冷记忆缩减**：减少 Chat Archive 召回数量、缩短单条内容长度
3. **笔记结果缩减**：减少 RAG 注入的 chunk 数量

## 4. 专题研究技术方案

本期仅实现专题 CRUD、标签聚合笔记和专题内问答。

### 4.1 数据模型

```text
ResearchTopic {
  id: string
  name: string
  tags: string[]             // 1-N 个已有标签，标签间为 OR
  created_at: string
  updated_at: string
}

ChatSession {
  topic_id?: string          // 普通会话为空
}
```

专题只保存标签规则，不保存专题与笔记的静态关联。

### 4.2 接口

| 接口 | 用途 |
|---|---|
| `GET /api/research-topics` | 专题列表 |
| `POST /api/research-topics` | 创建专题 |
| `GET /api/research-topics/:topicId` | 专题详情 |
| `PUT /api/research-topics/:topicId` | 修改名称和标签 |
| `DELETE /api/research-topics/:topicId` | 删除专题，不删除笔记 |
| `GET /api/research-topics/:topicId/notes` | 查询当前匹配的有效笔记 |
| `POST /api/chat/messages/stream` | 增加 `topicId`，复用投资助手流式问答 |

### 4.3 专题笔记聚合

每次查询专题详情或发起问答时，根据专题最新标签实时计算资料范围：

```text
note.status = active
AND note.tags 包含任意一个 topic.tags
```

### 4.4 专题问答

```mermaid
sequenceDiagram
    participant U as 用户
    participant C as Chat API
    participant T as 专题服务
    participant P as 查询规划
    participant R as 笔记 RAG
    participant L as 投资助手回答模型

    U->>C: topicId + Query
    C->>T: 读取专题最新标签
    C->>P: 规划 Query
    P-->>C: 时间、标题关键词、retrieval_query
    C->>R: 专题标签 + 查询规划
    R-->>C: 专题范围内的召回片段
    C->>L: Query + 召回片段
    L-->>U: 答案 + 笔记引用
```

| 过滤维度 | 来源 | 规则 |
|---|---|---|
| 专题标签 | 后端根据 `topicId` 读取 | 强制边界，多标签 OR |
| 时间 | 查询规划 | 在专题范围内继续筛选 |
| 标题关键词 | 查询规划 | 在专题范围内继续筛选 |
| `retrieval_query` | 查询规划 | 用于全文和向量召回 |

最终候选条件：

```text
专题标签匹配
AND 查询规划时间匹配
AND 查询规划标题匹配
```

#### 专题问答与投资助手的编排差异

「大模型生成回答」阶段差异：投资助手由主 Agent 直接调用大模型生成答案；专题问答由主代理先拆解子任务并调度多个子代理，最后统一综合各子代理的回答。

```mermaid
flowchart TB
    U["用户问句"] --> C["Chat API 组装会话与 scope"]
    C --> P["单主 Agent 执行查询规划<br/>生成时间、标题关键词和 retrieval_query"]
    P --> RAG["单主 Agent 调用笔记 RAG<br/>在有效 scope 内检索"]
    RAG --> K["获得召回片段<br/>作为回答阶段的共享证据集"]
    K --> E{"回答生成方式"}

    subgraph X["投资助手：主 Agent 直接回答"]
        direction TB
        X1["主 Agent 组装回答 Prompt<br/>用户问句 + 召回片段 + 会话<br/>+ 用户记忆 + Skill Prompt"]
        X2["调用大模型"]
        X3["生成最终答案<br/>+ 笔记引用"]
        X1 --> X2 --> X3
    end

    subgraph T["专题问答：回答阶段拆分子代理"]
        direction TB
        T1["主代理构造任务规划 Prompt<br/>用户问句 + 专题上下文 + 共享召回片段<br/>+ 可用子代理功能说明"]
        T2["调用大模型<br/>将问句拆解为与子代理能力匹配的子任务"]
        T3["生成结构化调度计划<br/>子任务 + 目标子代理 + 输出要求"]
        D["分发子任务<br/>无依赖任务可并行执行"]
        A1["子代理 A<br/>子任务 + 自身 Skill Prompt<br/>+ 共享召回片段，调用大模型"]
        A2["子代理 B<br/>子任务 + 自身 Skill Prompt<br/>+ 共享召回片段，调用大模型"]
        AN["子代理 N<br/>子任务 + 自身 Skill Prompt<br/>+ 共享召回片段，调用大模型"]
        SR["子代理输出<br/>结构化回答 + 笔记引用"]
        T4["主代理收集全部子代理回答"]
        T5["调用大模型综合<br/>去重、处理冲突、校验引用和补足结构"]
        T6["生成专题最终答案<br/>+ 笔记引用"]

        T1 --> T2 --> T3 --> D
        D --> A1
        D --> A2
        D --> AN
        A1 --> SR
        A2 --> SR
        AN --> SR
        SR --> T4 --> T5 --> T6
    end

    E -->|"投资助手"| X1
    E -->|"专题问答"| T1
```

| 对比项 | 投资助手 | 专题问答 |
|---|---|---|
| 前置检索 | 单主 Agent 先完成查询规划和 RAG 检索 | 与投资助手相同，先由n单主 Agent 完成查询规划和专题范围内的 RAG 检索 |
| 回答阶段 Agent 形态 | 主 Agent 直接根据召回片段生成回答 | 主代理负责拆解和编排，多个子代理基于共享召回片段负责专项分析 |
| 任务规划 | 不额外拆分回答子任务 | 主代理将「用户问句 + 召回片段 + 可用子代理功能」交给大模型，生成子任务和调度计划 |
| Skill Prompt | 选中的 Skill Prompt 直接作用于主 Agent | 每个子代理绑定自身的功能定义和 Skill Prompt，仅处理分配给它的子任务 |
| 执行方式 | 主 Agent 基于前置召回结果完成单链路回答 | 子任务无依赖时并行执行，有依赖时按调度计划串行执行 |
| 结果生成 | 主 Agent 根据共享召回片段直接生成最终答案 | 各子代理先输出带引用的子回答，主代理再调用大模型综合为最终答案 |
| 笔记范围 | 由用户选择的 scope 和后端权限共同限定 | 所有主代理和子代理共用 `topicId` 对应的专题标签边界，任何子代理均不得放宽 |

## 5. 笔记热力图、日历、记忆管理技术方案

### 5.1 笔记事件数据模型

复用当前 `note_versions` 表，不新增事件表：

```text
NoteVersion {
  id: string
  note_id: string
  version_number: number
  lifecycle_status: active | expired | deleted
  operation: create | update | delete
  title: string
  created_at: string
}
```

- 新建、实际编辑或删除成功后，分别写入 `create/update/delete`。
- 未保存、保存失败或内容无变化时不生成事件。
- 删除后仅保留基础事件信息，并清理笔记正文和检索索引。

### 5.2 活跃概览与热力图

`GET /api/notes/activity` 从 `note_versions` 按北京时间自然日聚合事件：

| 指标 | 计算方式 |
|---|---|
| 全部笔记 | 当前有效笔记数 |
| 累计天数 | 有事件的自然日去重数 |
| 连续天数 | 从当天向前连续有事件的天数 |

侧栏和日历页复用同一份数据及颜色分级。热力图展示含当前月的最近四个月，按事件条数计算活跃度；点击日期进入日历并选中该日。

### 5.3 日历与 Timeline

| 接口 | 用途 |
|---|---|
| `GET /api/notes/activity` | 概览、热力图、当月活跃天数和事件总数 |
| `GET /api/notes/by-date?date=YYYY-MM-DD` | 查询当天发生过新建或编辑的相关笔记 |
| `GET /api/notes/timeline?from=&before=&action=&limit=` | 按时间倒序查询笔记事件 |

当天相关笔记只展示 `create/update`，同一笔记按天去重。Timeline 按时间倒序并按日期分组。点击事件时：

- `create/update`：笔记存在则进入详情，展示当前最新内容。
- `delete`：不进入详情，提示“该笔记已删除，无法查看”。

### 5.4 User Profile 管理

记忆管理：

```text
GET    /api/user-profile
POST   /api/user-profile/items
PUT    /api/user-profile/items/:memoryId
DELETE /api/user-profile/items/:memoryId
DELETE /api/user-profile/items
PUT    /api/user-profile/enabled
```

五个 Category 固定。新增、编辑、移动、删除、清空和启停由 Memory Service 校验并写入；成功后增加 Profile version，前端再刷新数据。关闭后停止 Extractor、Summarizer 和 Profile 注入，但保留已有记忆；重新开启后继续使用。

## 6. 测试与验收

### 6.1 User Profile

| 验收项 | 通过标准 |
|---|---|
| 固定分类 | 只包含 `response_preference`、`analysis_preference`、`long_term_interest`、`current_goal`、`user_boundary` 五类，不可新增、删除或重命名分类 |
| 实时记忆 | 用户明确表达长期偏好、目标、关注方向或边界时，正确执行 `add/update/delete`；临时要求和普通问题不写入 |
| 上下文指代 | 最近 5 轮只用于消解当前 Query 的指代，无法唯一确认时不生成记忆 |
| 并行与反馈 | 主回答与记忆识别并行，记忆失败不影响回答；只有持久化成功后才展示记忆变化 |
| 最新版本 | 记忆更新成功后 Profile 版本增加，下一轮对话使用最新有效记忆 |
| 周期整理 | 周期任务能够合并重复记忆、根据最新明确表达修正记忆，并仅在具备有效证据时新增或删除记忆 |
| 手动管理 | 用户可查看、新增、编辑、移动、删除和清空 Memory Item，写入失败时不展示为成功 |
| 操作记录 | 记忆变更记录操作类型、来源和触发 Query，用户可跳转到对应会话上下文 |
| 启停 | 关闭后停止 Extractor、Summarizer 和 Profile 注入但保留数据；重新开启后恢复使用 |
| 一致性 | 旧 Profile 版本不得覆盖新版本，同一 Query 不重复写入，同一批 operations 全部成功或全部失败 |

### 6.2 Chat Archive 与查询路由

| 验收项 | 通过标准 |
|---|---|
| 历史会话召回 | 仅在用户明确回顾历史对话或使用跨会话指代时召回 Chat Archive |
| 时间过滤 | 明确时间范围先按北京时间硬过滤；未给出明确时间时在最近 7 天内召回 |
| 低相关结果 | 无足够相关历史记录时明确说明未找到，不自动扩大时间范围 |
| 数据路由 | 普通问题不默认查询笔记或 Chat Archive；用户明确要求时可分别或同时召回 |
| 来源区分 | 回答正确区分用户历史原话、助手历史回复和笔记作者观点 |
| 会话删除 | 删除会话后，其消息和检索索引不再被 Chat Archive 召回 |

### 6.3 笔记活动与 Timeline

| 验收项 | 通过标准 |
|---|---|
| 侧栏 | 笔记首页可打开和收起覆盖式侧栏，展示用户信息、三个概览指标、热力图、日历和记忆入口 |
| 概览指标 | 「全部笔记」仅统计当前有效笔记；「累计天数」按有成功事件的自然日去重；「连续天数」从当天向前计算 |
| 热力图 | 侧栏和日历展示包含当前月的最近连续四个月，按每日 `create/update/delete` 事件条数计算活跃度 |
| 日历 | 默认展示当前月并可切换月份；点击日期后展示当天新建或编辑过的笔记，同一笔记按天去重 |
| 事件生成 | 新建、实际编辑或删除成功后各生成一条事件；未保存、保存失败或内容无变化时不生成事件 |
| Timeline | 按操作时间倒序展示 `create/update/delete`，每条展示操作类型、时间和操作发生时的标题 |
| 事件跳转 | 新建或编辑事件关联笔记仍存在时，进入笔记详情并展示当前最新内容；不展示修改前后 Diff |
| 删除事件 | 点击删除事件或已删除笔记的历史事件时，提示「该笔记已删除，无法查看」 |
| 事件查询 | 可按操作类型和时间查询笔记事件；需要总结相关笔记时，先查询事件得到 Note ID，再限定笔记 RAG 范围 |

### 6.4 研究专题

| 验收项 | 通过标准 |
|---|---|
| 专题 CRUD | 用户可创建、查看、修改和删除专题；专题必须设置名称和 1-N 个已有笔记标签 |
| 标签规则 | 多标签之间为 OR，笔记包含任意一个已选标签即进入专题范围 |
| 动态聚合 | 专题不复制笔记或保存静态笔记关联；笔记新建、标签变化或删除后，专题笔记列表实时更新 |
| 空状态 | 已选标签没有匹配笔记时仍可保存专题，详情页展示明确的无笔记状态 |
| 专题问答 | 从专题内发起问答时复用投资助手流式问答和笔记引用能力 |
| 检索边界 | 后端根据 `topicId` 读取最新专题标签，问答不得召回专题范围外的笔记，不使用外部知识 |
| 查询规划 | 专题标签作为强制边界，查询规划产生的时间、标题关键词和 `retrieval_query` 在专题范围内继续生效 |
| 专题会话 | 会话保存 `topic_id`，后续追问始终使用专题最新标签范围 |
| 删除边界 | 删除专题不删除任何原始笔记 |

## 7. 关键时间点

- 07.27 技术评审
- 07.31 内部演示
- 08.04/08.05 客户演示
