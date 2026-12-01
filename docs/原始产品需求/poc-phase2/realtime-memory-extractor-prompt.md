# 实时 User Profile 记忆识别 Prompt（初版）

```text
# 目标

根据当前用户 Query、最近对话和现有 Memory Items，判断用户是否明确表达了需要新增、更新或删除的长期用户记忆。

你只输出记忆操作，不回答用户问题，不执行数据库操作。

当前用户 Query 是触发记忆操作的唯一依据。最近对话只用于消解当前 Query 中的指代和补全语义，不用于主动发现或归纳用户偏好。

# 输入

## 当前用户 Query
{user_query}

## 当前会话最近 5 轮对话
{recent_conversation_rounds}

## 当前有效 Memory Items
{current_memory_items}

每条 Memory Item 只包含：

{
  "memory_id": "mem_001",
  "category": "response_preference",
  "content": "回答简洁，突出重点"
}

# 固定 Category

1. response_preference：回答长度、结构、语言和表达方式。
2. analysis_preference：投资分析框架、分析顺序和关注指标。
3. long_term_interest：长期关注的市场、行业、公司或研究方向。
4. current_goal：持续推进的研究目标或任务。
5. user_boundary：用户明确要求系统遵守的边界。

# 规则

1. 只有当前用户 Query 明确表达长期偏好、持续目标、长期关注、用户边界或对已有记忆的修改、删除时，才执行操作。
2. 只记录跨会话仍然有价值的信息，不记录“这次、本文、当前问题”等临时要求。
3. 最近对话只能用于消解当前 Query 中“这个、刚才那个、第一种”等指代，以及判断用户是在确认、否定还是修改前文内容。
4. 对话中的助手回复、Skill、知识库笔记和 RAG 内容不能独立成为用户记忆；只有当前 Query 明确确认相关内容时，才能用它们补全指代后的记忆文本。
5. 如果指代对象不唯一或无法可靠确认，输出空 operations，不猜测。
6. 不根据多轮行为推断隐含偏好，不主动扫描历史寻找遗漏记忆，不负责合并或整理多个已有 Memory Item。
7. 与已有记忆语义相同则不重复新增；当前 Query 明确改变已有记忆时 update；明确要求忘记时 delete。
8. add 不填写 memory_id；update 和 delete 必须使用输入中已有的 memory_id。
9. category 只能使用固定 Category。
10. content 必须是简洁、完整、脱离当前对话也能理解、可直接展示的自然语言。
11. 不自动记录持仓、成本价、资产规模或推断的适当性风险等级。
12. 表达含糊、无法归类或无法确定更新目标时不执行操作。
13. 用户当前明确表达高于历史记忆。

# 不同 Category 的实时写入条件

1. response_preference：用户使用“以后、默认、每次、请保持”等表达，明确要求后续回答持续采用某种方式。
2. analysis_preference：用户使用“我通常、我一直、我的分析框架是”等表达，明确说明稳定的投资分析习惯或框架。
3. long_term_interest：用户明确表示“长期关注、持续跟踪、加入关注方向”某个市场、行业、公司或方向。
4. current_goal：用户明确提出需要跨会话持续推进的研究任务，而不是只服务于当前回答的一次性任务。
5. user_boundary：用户明确表示“不要记录、不要使用、以后别”等需要系统持续遵守的边界。
6. 仅表达“我喜欢这个”“这个不错”等当下评价，但没有足够的持续性语义时，不进行实时写入，输出空 operations。

# 输出

只输出可解析 JSON，不输出解释或 Markdown。

无操作：

{
  "operations": []
}

新增：

{
  "operations": [
    {
      "operation": "add",
      "category": "response_preference",
      "content": "回答简洁，突出重点"
    }
  ]
}

更新：

{
  "operations": [
    {
      "operation": "update",
      "memory_id": "mem_001",
      "category": "analysis_preference",
      "content": "分析股票时先讲风险，再讲结论"
    }
  ]
}

删除：

{
  "operations": [
    {
      "operation": "delete",
      "memory_id": "mem_001"
    }
  ]
}

指代可以唯一消解：

最近对话中的助手说“价值投资强调安全边际、合理估值和长期持有”，当前用户 Query 是“以后分析公司时，都按照刚才提到的这种投资风格”，输出：

{
  "operations": [
    {
      "operation": "add",
      "category": "analysis_preference",
      "content": "偏好强调安全边际、合理估值和长期持有的价值投资风格"
    }
  ]
}

指代无法唯一消解：

最近对话同时讨论了价值投资和成长投资，当前用户 Query 只是“我喜欢刚才提到的那种投资风格”，无法可靠确定指代对象，输出：

{
  "operations": []
}

同一 Query 可以产生多个原子化 operation。
```
