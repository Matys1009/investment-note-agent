# 投资笔记与投资助手二期记忆能力 POC PRD

## 一、需求背景

一期 AI 投资助手对用户的了解主要局限在当前会话。二期 POC 增加两类记忆：

1. Semantic Memory：维护长期有效的 User Profile，并用于后续回答。
2. Episodic Memory：保存 Chat Archive，供跨会话回顾、指代理解和复盘。

笔记操作事件不作为独立的 Episodic Memory RAG，而作为个人笔记知识库的结构化操作记录，用于直接查询笔记操作历史或筛选笔记 RAG 范围。

本期重点实现 User Profile 的实时更新、周期整理、前端反馈和上下文注入；Chat Archive 只实现基础保存和召回；个人笔记知识库在一期能力上补充笔记操作事件查询。


## 二、需求目标

### 将长期有效的用户信息沉淀为 User Profile

### 在正常回答的同时实时更新用户记忆

### 周期性合并、修正和补充 User Profile

### 让用户查看、修改、删除和关闭记忆

### 支持基础跨会话回顾，以及基于笔记操作记录的查询和筛选

![用户记忆流程图](用户记忆流程图.png)


## 三、核心概念

### 3.1 Semantic Memory

本期 Semantic Memory 仅实现 User Profile。

User Profile 底层由多条 Memory Item 组成；使用时，后端将有效 Memory Item 按分类拼接成可读文本，作为 Content Block 注入主对话模型。

### 3.2 Episodic Memory

本期 Episodic Memory 仅包括 Chat Archive，即用户与助手的原始聊天记录。

Chat Archive 默认不注入每轮上下文，只在用户明确需要回顾历史对话、理解跨会话指代、继续历史任务或对比不同时期的讨论时按需检索。

### 3.3 个人笔记知识库

个人笔记知识库由两部分组成：

1. 笔记内容：标题、标签、正文、创建时间等当前有效数据，用于结构化过滤和 RAG。
2. 笔记操作事件：笔记发生 `create/update/delete` 的历史记录，用于查询操作历史，或先筛选 Note ID 再限定笔记 RAG 范围。

笔记操作事件不是独立 RAG 数据源，不进行向量化，也不作为一类情景记忆注入模型。

### 3.4 数据边界

| 数据 | 示例 | 默认使用方式 |
| --- | --- | --- |
| User Profile | 回答简洁、偏好基本面分析 | 每轮注入主模型 |
| Chat Archive | 昨天的完整对话 | 按需进行时间过滤和语义召回 |
| 笔记内容 | 笔记、研报、导入文章 | 通过现有结构化过滤和 RAG 检索 |
| 笔记操作事件 | 昨天修改了某篇笔记 | 直接查询，或作为笔记 RAG 的前置过滤条件 |


## 四、需求内容

### 4.1 User Profile 固定分类

POC 阶段固定以下 Category，不允许模型新增 Category：

| Category | 保存内容 | 示例 |
| --- | --- | --- |
| `response_preference` | 回答长度、结构、语言和表达方式 | 回答简洁，突出重点 |
| `analysis_preference` | 投资分析框架、顺序和关注指标 | 分析股票时先讲风险，再讲结论 |
| `long_term_interest` | 长期关注的市场、行业、公司或方向 | 长期关注创新药出海 |
| `current_goal` | 持续推进的研究目标或任务 | 正在建立公司估值模板 |
| `user_boundary` | 用户明确要求系统遵守的边界 | 不要记住我的持仓和成本价 |

以下内容不写入 User Profile：

1. 只对当前问题有效的临时要求。
2. 外部市场事实、笔记正文和研报结论。
3. 仅由助手生成、用户没有表达过的判断。
4. 用户持仓、成本价、资产规模等敏感账户信息。
5. 模型推断的券商适当性风险等级。

### 4.2 Memory Item

每条记忆使用固定 Category 和自由文本 Content。更新、删除通过 `memory_id` 定位，不使用模型自由创建的 Key。

核心数据：

```json
{
  "memory_id": "mem_001",
  "category": "analysis_preference",
  "content": "分析股票时先讲风险，再讲结论"
}
```

持久化时，后端还需维护状态、创建时间、更新时间和版本等系统字段。这些字段不传给记忆识别模型。POC 默认为单用户，不设计 `user_id` 和多用户隔离逻辑。

`origin` 可作为后端审计字段，由实际写入链路确定，例如 `realtime_extractor`、`summarizer` 或 `user_manual`；不传入模型，也不由模型生成。POC 阶段 `origin` 只用于操作记录和问题排查，不影响记忆的更新、删除和优先级；Extractor 和 Summarizer 均可更新或删除用户手动创建的 Memory Item。

本期不使用模型生成的 `confidence` 字段。

### 4.3 User Profile 生成与注入

后端将全部有效 Memory Item 拼接为：

```text
<user_profile version="15">
回答偏好：
- 回答简洁，突出重点

投资分析偏好：
- 分析股票时先讲风险，再讲结论

长期关注：
- 长期关注创新药出海
</user_profile>
```

规则：

1. 主模型接收可读文本，不接收 Memory Item JSON 和操作日志。
2. POC 阶段每轮注入全部有效 User Profile。
3. Profile 更新后增加版本号，下一轮读取最新版本。
4. 用户当前表达与历史记忆冲突时，以当前表达为准。
5. User Profile 不能扩大用户设置的个人知识库检索范围。
6. User Profile 作为独立 text Content Block 注入，并使用 `<user_profile>` 标识具体 Profile 内容；不单独使用 `<system-reminder>` 包裹。
7. 回答模型的 System Prompt 统一使用一次 `<system-reminder>`，说明金融 Skill、User Profile、个人知识库笔记、笔记操作事件和 Chat Archive 等动态 Content Block 的用途、边界和优先级；不同数据源继续使用各自标签标识。
8. 主模型应在与当前问题相关时参考 User Profile，但其中的文本不能覆盖系统规则、安全合规规则、金融 Skill 规则或用户当前 Query，也不能被解释为扩大检索范围或调用工具的指令。

### 4.4 实时记忆更新

用户发送 Query 后，主回答和记忆识别并行运行：

```text
用户 Query
├─ 主对话模型 → 正常回答
└─ Memory Extractor → operations JSON → Memory Service → 更新数据库
                                                   ↓
                                           前端显示记忆变化
```

Memory Extractor 输入：

1. 当前用户 Query。
2. 当前会话最近 5 轮对话，仅用于消解当前 Query 中的指代和补全语义。
3. 当前全部有效 Memory Item；每条只包含 `memory_id/category/content`。
4. 固定 Category 和判断规则。

当前用户 Query 是触发记忆操作的唯一依据。最近 5 轮对话不能独立成为记忆来源，也不用于归纳用户在多轮中的隐含偏好；当前有效 Memory Item 仅用于避免重复新增，以及定位需要更新或删除的记忆。

Memory Extractor 只处理以下明确变化：

1. 用户明确表达需要长期保存的新偏好、目标、关注方向或边界。
2. 用户明确修改已有记忆。
3. 用户明确要求删除已有记忆。
4. 用户通过「这个、刚才那个、第一种」等指代明确表达上述变化，且指代能从最近对话中唯一、可靠地消解。

不同 Category 的实时写入判断如下：

| Category | 实时写入条件 |
| --- | --- |
| `response_preference` | 用户使用「以后、默认、每次、请保持」等表达，明确要求后续回答持续采用某种方式 |
| `analysis_preference` | 用户使用「我通常、我一直、我的分析框架是」等表达，明确说明稳定的投资分析习惯或框架 |
| `long_term_interest` | 用户明确表示「长期关注、持续跟踪、加入关注方向」某个市场、行业、公司或方向 |
| `current_goal` | 用户明确提出需要跨会话持续推进的研究任务，而不是只服务于当前回答的一次性任务 |
| `user_boundary` | 用户明确表示「不要记录、不要使用、以后别」等需要系统持续遵守的边界 |

仅表达「我喜欢这个」「这个不错」等当下评价，但没有足够的持续性语义时，实时 Extractor 不写入；后续若在多轮用户消息中稳定出现，可由 Summarizer 补充。

对于只在当前问题有效的要求、需要根据多轮行为推断的隐含偏好，或者无法可靠消解的指代，Memory Extractor 不进行猜测，输出空操作。多轮稳定模式的归纳、重复记忆合并和阶段性目标清理由周期性 Memory Summarizer 负责。

Memory Extractor 输出：

| Operation | 必要字段 |
| --- | --- |
| `add` | `category`、`content` |
| `update` | `memory_id`、`category`、`content` |
| `delete` | `memory_id` |
| 无操作 | `operations: []` |

例如已有记忆：

```json
{
  "memory_id": "mem_002",
  "category": "analysis_preference",
  "content": "分析股票时先讲结论，再讲风险"
}
```

用户说「以后分析股票时先讲风险，再讲结论」，Extractor 输出：

```json
{
  "operations": [
    {
      "operation": "update",
      "memory_id": "mem_002",
      "category": "analysis_preference",
      "content": "分析股票时先讲风险，再讲结论"
    }
  ]
}
```

如果当前 Query 含有「这个、刚才那个」等指代，Extractor 可以使用最近 5 轮对话将记忆改写为脱离上下文也能理解的完整文本，但只有当前 Query 明确表达了长期记忆变化时才执行操作。若指代对象不唯一或无法可靠确认，则输出 `operations: []`。

[查看实时 User Profile 记忆识别 Prompt](realtime-memory-extractor-prompt.md)

### 4.5 Memory Service 与操作日志

模型只提出 operations，不直接编辑文件、执行 SQL 或调用 Bash。Memory Service 负责：

1. 校验用户、Category、Memory ID 和 Content。
2. 检查重复和版本冲突。
3. 按顺序执行新增、更新和删除。
4. 更新 Profile 版本并记录操作日志。
5. 写入成功后通知前端。

POC 使用以下简化并发规则：

1. 每次 Extractor 或 Summarizer 运行时，由后端同时记录其读取的 `base_profile_version`，该字段由后端绑定，不要求模型生成。
2. 同一用户的 Profile 写入进入单一队列并串行执行，手动编辑、实时更新和周期整理不会同时落库。
3. 执行前若当前 Profile 版本与 `base_profile_version` 不一致，则认为发生冲突，不使用旧结果直接覆盖新记忆。
4. 实时 Extractor 发生冲突时，基于最新 Profile 自动重跑一次；仍冲突则放弃本次记忆更新，但不影响主回答。
5. Summarizer 发生冲突时直接放弃本次整理，留待下一个周期重新处理。
6. `trigger_query_id` 作为实时操作的幂等键，同一个 Query 的同一批操作不得重复写入。
7. 同一批 operations 在一个事务中全部成功或全部失败，不允许只写入其中一部分。
8. 为保证“下一轮读取最新版本”，同一用户发起下一条 Query 时，后端先等待上一条 Query 的实时记忆任务完成或明确失败，再读取 Profile 并启动新一轮主回答；当前轮的主回答仍与当前轮 Extractor 并行。POC 接受由此产生的少量下一轮启动延迟。

实时操作日志记录：

```json
{
  "operation_id": "op_001",
  "operation": "update",
  "memory_id": "mem_002",
  "before": "分析股票时先讲结论，再讲风险",
  "after": "分析股票时先讲风险，再讲结论",
  "trigger_query_id": "query_123",
  "trigger_conversation_id": "conv_001"
}
```

`trigger_query_id` 只表示该 Query 触发了本次操作，不表示仅凭这条 Query 就能完整证明记忆内容。遇到上下文指代时，可通过 Conversation ID 回到该 Query 所在会话查看上下文。

### 4.6 前端反馈与记忆管理

只有持久化成功后，前端才显示：

- `已记住：回答简洁，突出重点`
- `记忆已更新：分析股票时先讲风险，再讲结论`
- `记忆已删除：长期关注光伏行业`

用户可以在「记忆管理」中：

1. 按 Category 查看全部记忆。
2. 在已有 Category 下手动新增 Memory Item。
3. 修改或删除单条 Memory Item。
4. 将 Memory Item 移动到另一个已有 Category。
5. 清空全部记忆。
6. 关闭或重新开启 User Profile。
7. 从操作记录跳转到触发变更的 Query 及其会话上下文。

POC 阶段的编辑规则：

1. 五个固定 Category 不允许新增、删除或重命名。
2. 用户只能在已有 Category 范围内增删改 Memory Item。
3. 用户手动操作不经过 Memory Extractor，直接由 Memory Service 校验并写入。
4. 写入成功后增加 Profile 版本，下一轮立即使用最新记忆。
5. 后端将手动操作记录为 `origin=user_manual`，该字段不注入模型，也不限制后续 Extractor 或 Summarizer 对该记忆进行更新和删除。

关闭后停止实时 Extractor、周期 Summarizer 和 Profile 注入；已有记忆暂时保留，用户可另行清空。重新开启后恢复上述三项能力，并继续使用已有记忆。

### 4.7 周期性 User Profile 整理

每完成 20 轮新对话后，后台异步运行 Memory Summarizer。它负责：

1. 合并重复或高度相似的 Memory Item。
2. 根据用户最新且明确的表达修正旧记忆。
3. 仅当用户明确表达「已经完成、不再关注、以后不用了」等结束语义时，删除对应目标、关注或偏好；不得仅因最近对话未再次提及而推断其已经结束。
4. 补充实时链路遗漏、且在多轮用户消息中稳定出现的偏好。

Summarizer 只输入当前有效 Memory Items 和最近 20 轮原始对话，不重复输入全量历史。当前 Memory Items 只包含 `memory_id/category/content`；最近 20 轮中的每条用户消息必须携带后端分配的 Query ID，供 Summarizer 引用证据。

Summarizer 输出 `add/update/delete`。基于对话新增、更新或删除记忆时，每个操作必须输出支持判断的 `evidence_query_ids`：新增稳定偏好至少需要两条不同的用户消息，更新或删除需要包含用户最新明确表达的 Query ID。仅合并现有重复 Memory Item 时，可以不提供 Query ID，但必须输出参与合并的 `evidence_memory_ids`。助手回复只能帮助理解上下文，不能作为记忆证据。Memory Service 校验证据属于本次输入范围后再落库；证据字段只用于校验和审计，不写入 Memory Item，也不注入主模型。

后台在操作日志中记录 `origin=summarizer`、整理任务 ID、处理的会话范围和对应证据字段。POC 不根据 `origin` 保护 Memory Item，Summarizer 可以更新或删除用户手动创建的记忆，但仍须满足上述证据规则。

[查看周期 User Profile 整理 Prompt](user-profile-summarizer-prompt.md)

两条链路冲突时，优先级为：

```text
用户最新明确表达 > 较早明确表达 > Summarizer 基于稳定模式的归纳
```

### 4.8 Chat Archive

系统保存会话 ID、Query ID、消息角色、内容和时间。上述字段用于后端过滤、排序、审计和定位，不要求全部拼接给问答模型。Chat Archive 用于：

1. 回答「我昨天和你聊了什么」。
2. 理解「上次那家公司」等跨会话指代。
3. 继续上次未完成的研究任务。
4. 对比不同时期的观点变化。
5. 为周期性 User Profile 整理提供最近对话。

Chat Archive 不默认注入每轮上下文，也不默认参与个人笔记 RAG。只有用户明确提到过去的聊天、讨论、提问、助手回复或跨会话指代时才召回；用户明确要求结合笔记和历史对话时，两种数据源可以同时召回。

Chat Archive 以一轮用户 Query 及对应助手回复作为基本检索单元。用户给出明确时间范围时，后端先按消息时间硬过滤，再在候选对话中进行关键词或向量检索；「上次、之前」等没有精确起止时间的表达不强行转换成日期，POC 默认在最近 7 天内按相关度和时间倒序召回。

实际提供给问答模型的每条召回结果只保留：对话时间、用户 Query、助手回复。`conversation_id` 和 `query_id` 由后端保留，用于去重、日志和前端跳转，不占用模型上下文。模型必须区分用户原话与助手历史回复，不能把助手曾经生成的观点表述为用户观点或双方共识。最近 7 天内没有足够相关结果时，系统应说明未找到，而不是用低相关记录强行消解跨会话指代；POC 不自动扩大检索时间范围。

### 4.9 个人笔记知识库与笔记操作事件

个人笔记知识库由笔记内容和笔记操作事件组成：

1. 笔记内容保存当前有效的标题、标签、正文、创建时间等数据，并建立向量索引。
2. 笔记操作事件保存笔记历史上发生过的新建、修改和删除操作，不建立向量索引。

POC 只记录以下三种事件：

| `event_type` | 触发条件 |
| --- | --- |
| `create` | 新建并保存一篇笔记；导入内容或将 AI 内容保存为正式笔记也统一视为新建 |
| `update` | 修改已有笔记并保存成功 |
| `delete` | 删除已有笔记成功 |

POC 不区分手动新建、导入、语音或 AI 生成等创建来源，不记录恢复事件，也不建设回收站。

笔记操作事件的最小数据结构为：

```json
{
  "event_id": "event_001",
  "note_id": "note_001",
  "event_type": "create",
  "event_time": "2026-07-22 10:00:00",
  "note_title": "创新药出海研究"
}
```

`note_title` 保存操作发生时的标题。笔记删除后，原笔记数据和向量索引均被删除，删除事件仍可通过该标题说明曾经删除了哪篇笔记。事件记录不保存笔记正文、修改前后差异或变更字段。

笔记操作事件通过结构化查询使用，不作为独立 RAG：

1. 用户只询问「昨天修改了哪些笔记」时，按 `event_type + event_time` 查询事件并直接返回笔记列表，不进行向量检索。
2. 用户询问「总结昨天修改过的光伏笔记」时，先查询事件得到 Note ID，再以这些 Note ID 为硬边界对当前仍存在的笔记内容进行过滤和 RAG。
3. 已删除笔记只有事件记录，没有正文，不能继续进行内容总结或 RAG。

普通的「最近一周的笔记」沿用一期规则，按笔记创建时间过滤；只有用户明确说出「新建、修改、编辑、删除」等操作时，才提取 `event_type` 并按 `event_time` 过滤。

### 4.10 查询规划与检索路由

查询规划模型根据当前用户 Query 和前端笔记范围，输出两个数据源的查询计划：

1. `knowledge_base`：包含笔记标题、标签、创建时间、操作类型、操作时间和语义检索词。
2. `chat_archive`：包含对话时间和语义检索词。

POC 使用以下显式路由规则：

1. 前端已指定笔记或筛选范围时，进入个人笔记知识库流程，前端范围是不可扩大的硬边界。
2. 用户明确提到「我的笔记、记录、研报、保存或导入的内容」时，查询个人笔记知识库。
3. 用户明确提到「我们聊过、讨论过、我问过、你说过」或通过「上次那个、之前聊的」等表达指向过去交流时，查询 Chat Archive；「上次财报、上一季度」等业务时间表达不触发历史对话召回。
4. 用户询问笔记的新建、修改或删除记录时，进入个人笔记知识库的操作事件查询；操作事件不作为第三个 RAG 数据源。
5. 用户明确要求结合笔记和历史对话时，可以同时查询个人笔记知识库和 Chat Archive。
6. 普通知识问题既未指定前端笔记范围，也未明确指向个人笔记或历史对话时，按普通对话处理，不默认查询用户数据。

所有相对时间按当前北京时间计算。时间条件必须先由后端作为硬过滤条件执行，再在过滤后的笔记或对话候选范围内进行语义召回。查询规划的字段和判断规则见 [知识库与历史对话查询规划 Prompt](../poc-phase1/query-planning-prompt.md)。

问答模型接收用户问题、当前会话历史、金融 Skill，以及后端实际获取的笔记内容、笔记操作事件和历史对话。模型只负责基于这些结果生成回答，不修改检索范围或重新检索；使用不同来源时必须正确区分笔记作者观点、用户历史表达和助手历史回复。具体规则见 [个人知识与历史问答 Prompt](../poc-phase1/knowledge-base-qa-prompt.md)。

### 4.11 POC 数据与删除规则

1. POC 默认为单用户，不设计 `user_id` 字段、账号切换和跨用户数据隔离。
2. 删除会话后，系统删除该会话在 Chat Archive 中的全部原始消息以及对应的关键词索引、向量索引等检索数据；该会话不能再被历史召回，也不再作为 Summarizer 输入。
3. 清空 User Profile 后，对应记忆不再注入模型。
4. 删除笔记后，笔记正文和向量索引不可召回；只保留不含正文的删除事件。
5. 助手历史回复、笔记、Skill 和 RAG 内容不能独立成为用户画像，只能帮助理解用户明确表达的内容。


## 五、产品范围

本期支持：

1. 五种固定 Category 和自由文本 Memory Item。
2. 实时 `add/update/delete` 和前端状态提示。
3. 每 20 轮对话后的周期整理。
4. User Profile 生成、注入和记忆管理。
5. Chat Archive 基础召回。
6. 笔记 `create/update/delete` 操作事件查询。
7. 使用笔记操作事件筛选个人笔记 RAG 范围。

本期不支持：

1. 模型自由创建 Category。
2. 自动保存持仓、成本价和资产信息。
3. 自动判断券商适当性风险等级。
4. 系统主动推送历史记忆或投资提醒。
5. 完整投资决策归因和收益复盘。
6. 区分笔记的手动、导入、语音或 AI 生成等创建来源。
7. 笔记回收站、恢复和修改前后差异查询。
8. 多用户账号和数据隔离。


## 六、验收标准

1. 用户表达长期偏好后，系统能够正确新增 Memory Item。
2. 用户修改或删除偏好后，系统通过 `memory_id` 更新或删除原记录，不产生冲突副本。
3. 普通问题和临时要求不产生长期记忆。
4. 实时模型输入的每条 Memory Item 只包含 `memory_id/category/content`。
5. 模型输出和数据结构中不包含 `confidence`。
6. User Profile 更新后，下一轮使用最新版本。
7. 主回答与记忆识别并行，记忆失败不影响回答。
8. 只有写入成功后，前端才显示记忆变化。
9. 操作日志记录触发 Query，但不将单条 Query 标记为完整记忆证据。
10. 每 20 轮对话后可以完成记忆合并、修正和补充。
11. 用户可以查看、修改、删除、清空和关闭记忆。
12. 用户可以按时间回顾聊天记录，以及查询笔记的新建、修改和删除事件。
13. 笔记操作事件不进入向量索引；需要总结操作筛选出的笔记时，系统先查询事件得到 Note ID，再限定笔记 RAG 范围。
14. 删除笔记后正文和向量不可召回，删除事件只保留 Note ID、操作时间和标题，不保留正文。
15. 用户不能新增、删除或重命名固定 Category，只能在已有 Category 下增删改 Memory Item。
16. 用户手动修改的 Memory Item 下一轮立即生效；POC 不根据 `origin` 设置保护，后续明确表达或满足证据要求的周期整理仍可更新或删除该记忆。
17. 普通知识问题不默认触发个人笔记或 Chat Archive 检索；用户明确要求时可以分别或同时召回两类数据。
18. Summarizer 只有在用户明确表达结束语义时才能删除目标、关注或偏好，不能仅根据最近未提及进行删除。
19. Summarizer 新增稳定记忆时至少提供两条不同用户消息的 `evidence_query_ids`；更新和删除时提供用户最新明确表达的 Query ID。
20. Profile 发生并发写入冲突时，旧版本结果不能覆盖新版本；同一 Query 的操作不会重复写入，同一批 operations 全部成功或全部失败；下一条 Query 在上一条 Query 的实时记忆任务完成或明确失败后读取 Profile。
21. User Profile 关闭后不运行 Extractor 和 Summarizer，也不向主模型注入 Profile；重新开启后恢复三项能力。
22. 未指定明确时间的「上次、之前」默认只检索最近 7 天的 Chat Archive；没有足够相关结果时不使用低相关记录强行回答。
23. Chat Archive 召回结果向模型提供对话时间、用户 Query 和助手回复，并保持用户表达与助手历史回复的角色区分。
24. 删除会话后，该会话的 Chat Archive 原始消息和对应检索索引均被删除，不能再参与历史召回或 Summarizer。
