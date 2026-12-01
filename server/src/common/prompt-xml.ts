export const PROMPT_XML_INTROS = {
  assistant_answer: '这是系统将原样保存为投资笔记正文的助手回答：',
  asr_transcript: '这是需要整理为投资笔记的 ASR 语音转写文本：',
  available_topics: '这是本轮可供推荐的已有专题 JSON 数组：',
  available_roles: '这是本轮允许你选择的内置分析角色：',
  chat_archive: '这是系统为本轮召回的跨 Session 历史对话：',
  context_note_count: '这是本轮可供你分析的专题笔记数量：',
  conversation_rounds: '这是本次需要你分组和总结的已完成问答轮次 JSON 数组：',
  current_datetime: '这是当前北京时间：',
  current_memory_items: '这是当前有效的 Memory Items JSON 数组：',
  financial_skill: '这是用户本轮显式选择并允许你采用的金融 Skill 分析框架：',
  knowledge_base_notes: '这是系统为本轮召回的个人知识库笔记：',
  new_conversation_rounds: '这是本次需要你分析的最近一批原始对话 JSON 数组：',
  recent_conversation_rounds: '这是当前会话最近 5 轮用于消解指代的对话 JSON 数组：',
  recent_time_ranges: '这是最近 1 天、3 天和 7 天的确定起止时间：',
  role_outputs: '这是本轮已完成或失败、等待你综合的角色分析卡片：',
  scope_source: '这是前端提供的笔记范围状态：',
  session_context: '这是当前投资专题 Session 中用于理解本轮问题和指代的近期对话：',
  topic_metadata: '这是当前专题的名称和标签：',
  user_profile: '这是你长期观察用户行为同时与用户沟通记录下的用户画像：',
  user_query: '这是用户本轮需要你处理的原始 Query：',
} as const;

export type PromptXmlTag = keyof typeof PROMPT_XML_INTROS;

interface BuildPromptXmlOptions {
  attributes?: Record<string, string | number>;
  escapeContent?: boolean;
}

export function buildPromptXml(
  tag: PromptXmlTag,
  value: string,
  options: BuildPromptXmlOptions = {},
): string {
  const intro = PROMPT_XML_INTROS[tag];
  const unwrapped = unwrapPromptXml(value, tag);
  const body = unwrapped.trim() ? unwrapped : '无';
  const content = body.trimStart().startsWith(intro)
    ? body
    : `${intro}\n${body}`;
  const renderedContent = options.escapeContent ? escapeXml(content) : content;
  const attributes = Object.entries(options.attributes ?? {})
    .map(([name, attributeValue]) => ` ${name}="${escapeXml(String(attributeValue))}"`)
    .join('');
  return `<${tag}${attributes}>\n${renderedContent}\n</${tag}>`;
}

function unwrapPromptXml(value: string, tag: PromptXmlTag): string {
  const trimmed = value.trim();
  const openingTag = new RegExp(`^<${tag}(?:\\s[^>]*)?>\\s*`);
  const closingTag = new RegExp(`\\s*</${tag}>$`);
  if (!openingTag.test(trimmed) || !closingTag.test(trimmed)) return value;
  return trimmed.replace(openingTag, '').replace(closingTag, '').trim();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
