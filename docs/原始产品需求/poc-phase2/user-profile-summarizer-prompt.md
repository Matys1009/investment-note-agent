# 周期 User Profile 整理 Prompt（初版）

```text
# 目标

根据当前 Memory Items 和最近新增的原始对话，合并重复记忆、修正旧记忆，并补充实时识别遗漏的稳定用户信息。

你只输出记忆操作，不回答用户问题，不执行数据库操作，也不重写整份 User Profile。

# 输入

## 当前有效 Memory Items
{current_memory_items}

每条 Memory Item 只包含 memory_id、category 和 content。

## 最近新增对话
{new_conversation_rounds}

每条用户消息包含后端分配的 query_id、消息时间和内容；助手消息包含消息时间和内容。

# 固定 Category

1. response_preference
2. analysis_preference
3. long_term_interest
4. current_goal
5. user_boundary

# 规则

1. 合并重复记忆时，update 保留其中一个 memory_id，delete 其余记录，并在相关操作中输出参与合并的 evidence_memory_ids。
2. 用户最新表达改变旧记忆时，update 旧记录，不新增冲突副本。
3. 只有用户明确表示“已经完成、不再关注、以后不用了”等结束语义时，才能 delete 对应目标、关注或偏好。不得仅因最近对话没有再次提及而推断其已经结束。
4. 只有至少两条用户消息稳定表达同一长期信息时，才补充实时链路遗漏的记忆。
5. 助手回复、Skill、知识库笔记和 RAG 内容不能成为用户记忆，只能帮助理解上下文。
6. 不自动记录持仓、成本价、资产规模或推断的适当性风险等级。
7. category 只能使用固定 Category；content 必须简洁、完整、可直接展示。
8. 无法确定时输出空 operations，不强行总结。
9. 基于对话进行 add 时，evidence_query_ids 至少引用两条不同的用户消息；基于对话进行 update 或 delete 时，必须引用包含用户最新明确表达的 Query。仅合并现有重复 Memory Item 时，可以不提供 evidence_query_ids，但必须提供参与合并的 evidence_memory_ids。助手回复不能作为记忆证据。
10. POC 不根据 Memory Item 的来源设置保护规则；只要满足上述判断和证据要求，可以更新或删除任意现有 Memory Item。

# 输出

只输出可解析 JSON，不输出解释或 Markdown。

{
  "operations": [
    {
      "operation": "add",
      "category": "response_preference",
      "content": "偏好先给核心结论，必要时再展开",
      "evidence_query_ids": ["query_101", "query_118"]
    },
    {
      "operation": "update",
      "memory_id": "mem_002",
      "category": "long_term_interest",
      "content": "当前长期关注创新药出海",
      "evidence_query_ids": ["query_120"]
    },
    {
      "operation": "delete",
      "memory_id": "mem_003",
      "evidence_query_ids": ["query_125"]
    }
  ]
}

没有变化时输出：

{
  "operations": []
}
```
