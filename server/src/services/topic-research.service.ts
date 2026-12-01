import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  LlmGatewayService,
  type LlmMessage,
  type LlmMessageContent,
  type LlmStreamEvent,
} from '../ai/llm-gateway.service';
import type { ChatCitationDto } from '../api/dto/chat.dto';
import type { ChatScopeDto } from '../api/dto/chat.dto';
import type { ChatMessageRecord } from '../store/chat.store';
import type { ResearchTopicResponseDto } from '../api/dto/research-topic.dto';
import { RagService, type RagStreamEvent, type TopicRagContext } from './rag.service';
import { SkillService } from './skill.service';
import { stripAssistantReferenceLabels } from '../common/assistant-references';
import { loadPrompt } from '../common/prompt-registry';
import { buildPromptXml, type PromptXmlTag } from '../common/prompt-xml';

export type TopicRoleId =
  | 'industry_strategist'
  | 'financial_report_analyst'
  | 'valuation_analyst'
  | 'signal_chief'
  | 'short_term_trader'
  | 'contrarian_investor';

export interface TopicRoleDefinition {
  roleId: TopicRoleId;
  displayName: string;
  description: string;
  promptId: string;
  iconKey?: string;
}

export type TopicResearchStreamEvent = RagStreamEvent
  | { type: 'role_plan'; mode: 'direct' | 'multi_role'; selectedRoles: TopicRoleDefinition[]; selectedFinancialSkills: TopicFinancialSkillDefinition[] }
  | { type: 'role_start'; roleId: string }
  | { type: 'role_reset'; roleId: string }
  | { type: 'role_thinking_delta'; roleId: string; content: string }
  | { type: 'role_delta'; roleId: string; content: string }
  | { type: 'role_done'; roleId: string; outputTokens?: number }
  | { type: 'role_error'; roleId: string; error: string }
  | { type: 'synthesis_start'; roleDurationMs: number }
  | { type: 'synthesis_delta'; content: string }
  | { type: 'synthesis_done' };

export interface TopicRoleResult {
  roleId: string;
  displayName: string;
  description: string;
  status: 'done' | 'error';
  content: string;
  thinkingContent?: string;
  outputTokens?: number;
  error?: string;
}

export interface TopicAnswerResult {
  answer: string;
  citations: ChatCitationDto[];
  contextNoteCount: number;
  chatArchiveTopicCount: number;
  chatArchiveReferences: TopicRagContext['chatArchiveReferences'];
  mode: 'direct' | 'multi_role';
  roles: TopicRoleResult[];
  roleDurationMs?: number;
  selectedSkillIds: string[];
}

interface TopicFinancialSkillDefinition {
  roleId: string;
  skillId: string;
  displayName: string;
  description: string;
}

interface TopicResearchRequest {
  question: string;
  topic: ResearchTopicResponseDto;
  topicNoteIds: string[];
  history: ChatMessageRecord[];
  userProfile?: string | Promise<string>;
  sessionId: string;
  skillId?: string;
  skillIds?: string[];
  topicRoleSelectionMode?: 'auto' | 'manual';
  roleIds?: string[];
  scope?: ChatScopeDto;
  deepThink?: boolean;
}

const ROLE_DEFINITIONS: TopicRoleDefinition[] = [
  { roleId: 'industry_strategist', displayName: '产业策略师', description: '分析产业阶段、供需斜率、资本开支、竞争格局和价值链利润分配；适用于笔记包含订单、产能、出货、价格、渗透率或资本开支等产业证据的问题。', promptId: 'topic-role-industry-strategist' },
  { roleId: 'financial_report_analyst', displayName: '财报研究员', description: '检查收入、利润、现金流、分部、订单和管理层指引，判断投资叙事是否兑现；适用于笔记包含明确报告期财务或经营数据的问题。', promptId: 'topic-role-financial-report-analyst' },
  { roleId: 'valuation_analyst', displayName: '估值分析师', description: '分析估值口径、历史水位、盈利匹配度和价格隐含预期；适用于笔记包含估值指标、历史分位、预测盈利或现金流等可复核输入的问题。', promptId: 'topic-role-valuation-analyst' },
  { roleId: 'signal_chief', displayName: '信号派首席', description: '用政策、产业、事件和资金四层信号判断增强、钝化、分歧或转弱；适用于笔记至少覆盖两层且包含时间信息的趋势确认或催化问题。', promptId: 'topic-role-signal-chief' },
  { roleId: 'short_term_trader', displayName: '短线冲浪手', description: '从价格趋势、成交资金、板块广度、龙头带动性和催化密度判断短期右侧信号；适用于笔记包含日期明确的近期盘面数据的问题。', promptId: 'topic-role-short-term-trader' },
  { roleId: 'contrarian_investor', displayName: '逆向投资人', description: '识别基本面与一致预期、估值或拥挤度之间的错位并排查价值陷阱；适用于笔记同时包含情绪或价格位置与基本面变化证据的问题。', promptId: 'topic-role-contrarian-investor' },
];

// The provider reports one combined output usage value for thinking and
// answer blocks. Role cards intentionally expose answer tokens only, so use
// the same lightweight display estimator as the streaming UI for that split.
function estimateRoleOutputTokens(text: string): number {
  if (!text) return 0;
  const cjkCount = text.match(/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g)?.length ?? 0;
  const nonCjk = text.replace(/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g, ' ');
  const otherTokens = nonCjk.match(/[A-Za-z0-9]+|[^\sA-Za-z0-9]/gu) ?? [];
  return cjkCount + otherTokens.reduce((total, token) => (
    total + (/^[A-Za-z0-9]+$/.test(token) ? Math.max(1, Math.ceil(token.length / 4)) : 1)
  ), 0);
}

@Injectable()
export class TopicResearchService {
  private readonly logger = new Logger(TopicResearchService.name);

  constructor(
    @Inject(RagService) private readonly ragService: RagService,
    @Inject(LlmGatewayService) private readonly llmGateway: LlmGatewayService,
    @Inject(SkillService) private readonly skillService: SkillService,
  ) {}

  async *answer(request: TopicResearchRequest): AsyncGenerator<TopicResearchStreamEvent, TopicAnswerResult, unknown> {
    const contextGenerator = this.ragService.prepareTopicContext({
      question: request.question,
      topicNoteIds: request.topicNoteIds,
      scope: request.scope,
      history: request.history,
      userProfile: request.userProfile,
      sessionId: request.sessionId,
    });
    let context: TopicRagContext | undefined;
    while (true) {
      const next = await contextGenerator.next();
      if (next.done) {
        context = next.value;
        break;
      }
      yield next.value;
    }
    if (!context) throw new Error('专题共享上下文准备失败');

    const requestedSkillIds = Array.from(new Set([
      ...(request.skillIds ?? []),
      ...(request.skillId ? [request.skillId] : []),
    ].filter(Boolean)));
    const manualSelection = request.topicRoleSelectionMode === 'manual';
    const plannedParticipantIds = manualSelection
      ? []
      : await this.planRoles(request, context);
    const selectedRoleIds = manualSelection
      ? Array.from(new Set(request.roleIds ?? []))
      : plannedParticipantIds.filter((id) => !id.startsWith('financial_skill:'));
    const plannedSkillIds = plannedParticipantIds.flatMap((id) => (
      id.startsWith('financial_skill:') ? [id.slice('financial_skill:'.length)] : []
    ));
    const effectiveSkillIds = Array.from(new Set([
      ...requestedSkillIds,
      ...plannedSkillIds,
    ]));
    const selectedRoles = ROLE_DEFINITIONS.filter((role) => selectedRoleIds.includes(role.roleId));
    const resolvedSkills = effectiveSkillIds.flatMap((skillId) => {
      const skill = this.skillService.getById(skillId);
      return skill ? [skill] : [];
    });
    const selectedParticipantCount = selectedRoles.length + resolvedSkills.length;
    if (manualSelection && selectedParticipantCount === 0) {
      throw new Error('手动推荐模式请至少选择一个投资技能或系统角色');
    }
    const mode: 'direct' | 'multi_role' = manualSelection
      ? 'multi_role'
      : plannedParticipantIds.length >= 2
        ? 'multi_role'
        : 'direct';
    const selectedSkills = mode === 'multi_role'
      ? resolvedSkills
      : [];
    const selectedFinancialSkills = selectedSkills.map((skill) => ({
      roleId: `financial_skill:${skill.id}`,
      skillId: skill.id,
      displayName: `投资技能 · ${skill.name}`,
      description: skill.description,
    }));
    yield { type: 'role_plan', mode, selectedRoles, selectedFinancialSkills };

    if (mode === 'direct') {
      let answer = '';
      for await (const event of this.llmGateway.stream({
        purpose: 'topic-direct-answer',
        system: [{ type: 'text', text: loadPrompt('topic-direct-answer') }],
        messages: this.buildDirectMessages(request.history, request, context),
        maxTokens: request.deepThink ? 64_000 : 8_000,
        temperature: 0.4,
        deepThink: request.deepThink,
      })) {
        if (event.type === 'error') throw new Error(event.error);
        if (event.type === 'delta') {
          if (event.contentType === 'thinking') {
            if (request.deepThink) yield event;
          } else {
            answer += event.delta;
            yield event;
          }
        }
      }
      return this.result(answer, context, mode, [], []);
    }

    const participants = [
      ...selectedRoles.map((role) => ({
        roleId: role.roleId,
        displayName: role.displayName,
        description: role.description,
        prompt: loadPrompt(role.promptId),
        input: this.buildTopicInput(request, context),
      })),
      ...selectedSkills.map((selectedSkill) => {
        const definition = selectedFinancialSkills.find((item) => item.skillId === selectedSkill.id)!;
        return {
          roleId: definition.roleId,
          displayName: definition.displayName,
          description: definition.description,
          prompt: loadPrompt('topic-financial-skill-card'),
          input: this.buildTopicInput(request, context, { financialSkill: selectedSkill.prompt }),
        };
      }),
    ];

    const roleResults = new Map<string, TopicRoleResult>();
    const roleAnalysisStartedAt = Date.now();
    for await (const event of this.runParticipants(
      participants,
      request.history,
      roleResults,
      request.deepThink ?? false,
    )) {
      yield event;
    }
    const roleDurationMs = Date.now() - roleAnalysisStartedAt;
    const results = participants.map((participant) => roleResults.get(participant.roleId) ?? ({
      roleId: participant.roleId,
      displayName: participant.displayName,
      description: participant.description,
      status: 'error' as const,
      content: '',
      error: '生成未完成',
    }));
    const successfulParticipants = results.filter((item) => item.status === 'done');
    const builtInSuccess = successfulParticipants.filter((item) => !item.roleId.startsWith('financial_skill:'));
    if (successfulParticipants.length === 0) {
      throw new Error('本轮所选分析角色均生成失败，请稍后重试');
    }
    if (!manualSelection && selectedRoles.length > 0 && builtInSuccess.length === 0) {
      throw new Error('本轮内置分析角色均生成失败，请稍后重试');
    }

    yield { type: 'synthesis_start', roleDurationMs };
    let answer = '';
    for await (const event of this.llmGateway.stream({
      purpose: 'topic-synthesis',
      system: [{ type: 'text', text: loadPrompt('topic-synthesis') }],
      messages: this.buildMessages(
        [],
        this.buildTopicInput(request, context, {
          roleOutputs: this.formatRoleOutputs(results),
          sessionContext: this.formatSessionContext(request.history),
        }),
      ),
      maxTokens: request.deepThink ? 64_000 : 12_000,
      temperature: 0.5,
      deepThink: request.deepThink,
    })) {
      if (event.type === 'error') throw new Error(event.error);
      if (event.type === 'delta') {
        if (event.contentType === 'thinking') {
          if (request.deepThink) yield event;
        } else {
          answer += event.delta;
          yield { type: 'synthesis_delta', content: event.delta };
        }
      }
    }
    yield { type: 'synthesis_done' };
    return this.result(answer, context, mode, results, selectedSkills.map((skill) => skill.id), roleDurationMs);
  }

  private async planRoles(request: TopicResearchRequest, context: TopicRagContext): Promise<string[]> {
    if (context.contextNoteCount === 0) return [];
    const availableRoles = [
      ...ROLE_DEFINITIONS.map(({ roleId, displayName, description }) => ({
        role_id: roleId,
        name: displayName,
        description,
      })),
      ...this.skillService.list().map((skill) => ({
        role_id: `financial_skill:${skill.id}`,
        name: `投资技能 · ${skill.name}`,
        description: skill.description,
      })),
    ];
    try {
      const raw = await this.llmGateway.complete({
        system: [{ type: 'text', text: loadPrompt('topic-role-router') }],
        messages: [{
          role: 'user',
          content: [
            this.buildXmlBlock('user_query', request.question),
            this.buildXmlBlock('session_context', this.formatSessionContext(request.history)),
            this.buildXmlBlock(
              'topic_metadata',
              `专题名称：${request.topic.name}\n专题标签：${request.topic.tags.join('、') || '无'}`,
            ),
            this.buildXmlBlock('user_profile', context.userProfile || '无'),
            this.buildXmlBlock('knowledge_base_notes', context.knowledge || '无'),
            this.buildXmlBlock('chat_archive', context.chatArchive || '无'),
            this.buildXmlBlock('available_roles', JSON.stringify(availableRoles, null, 2)),
          ],
        }],
        maxTokens: 600,
        temperature: 0.1,
      }, { purpose: 'topic-role-planning' });
      const match = raw.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]) as { mode?: unknown; selected_roles?: unknown };
        if (parsed.mode === 'direct') return [];
        if (parsed.mode === 'multi_role' && Array.isArray(parsed.selected_roles)) {
          const allowed = new Set(availableRoles.map((role) => role.role_id));
          const selected = Array.from(new Set(parsed.selected_roles.filter((item): item is string => (
            typeof item === 'string' && allowed.has(item)
          ))));
          if (selected.length >= 2 && selected.length <= Math.min(6, availableRoles.length)) return selected;
        }
      }
    } catch (error) {
      this.logger.warn(`Topic role planning failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return this.fallbackRoles(request.question);
  }

  private fallbackRoles(question: string): TopicRoleId[] {
    const analytical = /分析|逻辑|风险|判断|评估|影响|机会|前景|怎么看|如何看|决策|建议|跟踪|催化|变化|配置|投资/.test(question);
    if (!analytical || /多少篇|有哪些笔记|列出|在哪里|哪篇|标题/.test(question)) return [];
    if (/短线|盘面|走势|涨跌|成交|换手|主力|资金流|技术面|支撑位|压力位|追涨|轮动/.test(question)) {
      return ['short_term_trader', 'signal_chief', 'contrarian_investor'];
    }
    if (/财报|业绩|营收|收入|利润|毛利|费用率|现金流|订单|合同负债|存货|应收|指引/.test(question)) {
      return ['financial_report_analyst', 'valuation_analyst', 'contrarian_investor'];
    }
    if (/政策|催化|信号|资金|共振|跟踪|变化|指标|验证|后续/.test(question)) {
      return ['signal_chief', 'industry_strategist', 'short_term_trader'];
    }
    return ['industry_strategist', 'valuation_analyst', 'contrarian_investor'];
  }

  private async *runParticipants(
    participants: Array<{
      roleId: string;
      displayName: string;
      description: string;
      prompt: string;
      input: LlmMessageContent[];
    }>,
    history: ChatMessageRecord[],
    results: Map<string, TopicRoleResult>,
    deepThink: boolean,
  ): AsyncGenerator<TopicResearchStreamEvent, void, unknown> {
    const queue: TopicResearchStreamEvent[] = [];
    let waiter: (() => void) | null = null;
    let active = participants.length;
    const push = (event: TopicResearchStreamEvent) => {
      queue.push(event);
      waiter?.();
      waiter = null;
    };

    for (const participant of participants) {
      void (async () => {
        push({ type: 'role_start', roleId: participant.roleId });
        let lastError = '';
        for (let attempt = 0; attempt < 2; attempt += 1) {
          let content = '';
          let thinkingContent = '';
          try {
            if (attempt > 0) push({ type: 'role_reset', roleId: participant.roleId });
            for await (const event of this.llmGateway.stream({
              purpose: `topic-role:${participant.roleId}:attempt:${attempt + 1}`,
              system: [{ type: 'text', text: participant.prompt }],
              messages: this.buildMessages(history, participant.input),
              maxTokens: deepThink ? 64_000 : 12_000,
              temperature: 0.5,
              deepThink,
            })) {
              if (event.type === 'error') throw new Error(event.error);
              if (event.type === 'delta') {
                if (event.contentType === 'thinking') {
                  if (deepThink) {
                    thinkingContent += event.delta;
                    push({ type: 'role_thinking_delta', roleId: participant.roleId, content: event.delta });
                  }
                } else {
                  content += event.delta;
                  push({ type: 'role_delta', roleId: participant.roleId, content: event.delta });
                }
              }
            }
            if (!content.trim()) {
              throw new Error(`${participant.displayName}未返回回答正文`);
            }
            results.set(participant.roleId, {
              roleId: participant.roleId,
              displayName: participant.displayName,
              description: participant.description,
              status: 'done',
              content,
              thinkingContent: thinkingContent || undefined,
              outputTokens: estimateRoleOutputTokens(content),
            });
            push({ type: 'role_done', roleId: participant.roleId, outputTokens: estimateRoleOutputTokens(content) });
            return;
          } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
          }
        }
        results.set(participant.roleId, {
          roleId: participant.roleId,
          displayName: participant.displayName,
          description: participant.description,
          status: 'error',
          content: '',
          error: lastError,
        });
        push({ type: 'role_error', roleId: participant.roleId, error: lastError });
      })().finally(() => {
        active -= 1;
        waiter?.();
        waiter = null;
      });
    }

    while (active > 0 || queue.length > 0) {
      if (queue.length === 0) {
        await new Promise<void>((resolve) => { waiter = resolve; });
        continue;
      }
      yield queue.shift()!;
    }
  }

  private buildTopicInput(
    request: TopicResearchRequest,
    context: TopicRagContext,
    options: { financialSkill?: string; roleOutputs?: string; sessionContext?: string } = {},
  ): LlmMessageContent[] {
    const content = [
      this.buildXmlBlock(
        'topic_metadata',
        `专题名称：${request.topic.name}\n专题标签：${request.topic.tags.join('、') || '无'}`,
      ),
      this.buildXmlBlock('user_profile', context.userProfile || '无'),
    ];
    if (options.financialSkill !== undefined) {
      content.push(this.buildXmlBlock('financial_skill', options.financialSkill || '无'));
    }
    content.push(
      this.buildXmlBlock('knowledge_base_notes', context.knowledge || '无'),
      this.buildXmlBlock('chat_archive', context.chatArchive || '无'),
    );
    if (options.roleOutputs !== undefined) {
      content.push(this.buildXmlBlock('role_outputs', options.roleOutputs || '无'));
    }
    if (options.sessionContext !== undefined) {
      content.push(this.buildXmlBlock('session_context', options.sessionContext || '无'));
    }
    content.push(this.buildXmlBlock('user_query', request.question));
    return content;
  }

  private formatSessionContext(history: ChatMessageRecord[]): string {
    if (history.length === 0) return '无';
    return JSON.stringify(history.slice(-8).map((message) => ({
      role: message.role,
      content: message.role === 'assistant'
        ? stripAssistantReferenceLabels(message.content)
        : message.content,
      created_at: message.created_at,
    })), null, 2);
  }

  private formatRoleOutputs(results: TopicRoleResult[]): string {
    return results.map((result) => [
      `## ${result.displayName}`,
      `类型：${result.roleId.startsWith('financial_skill:') ? '金融 Skill' : '内置角色'}`,
      `状态：${result.status === 'done' ? '成功' : '失败'}`,
      result.status === 'done' ? result.content : `失败原因：${result.error ?? '未知'}`,
    ].join('\n')).join('\n\n');
  }

  private buildDirectMessages(
    history: ChatMessageRecord[],
    request: TopicResearchRequest,
    context: TopicRagContext,
  ): LlmMessage[] {
    return [
      {
        role: 'user',
        content: [
          this.buildXmlBlock('user_profile', context.userProfile || '无'),
          this.buildXmlBlock(
            'topic_metadata',
            `专题名称：${request.topic.name}\n专题标签：${request.topic.tags.join('、') || '无'}`,
          ),
        ],
      },
      ...history.slice(-8).map((message) => ({
        role: message.role,
        content: message.role === 'assistant'
          ? stripAssistantReferenceLabels(message.content)
          : message.content,
      })),
      {
        role: 'user',
        content: [
          this.buildXmlBlock('knowledge_base_notes', context.knowledge || '无'),
          this.buildXmlBlock('chat_archive', context.chatArchive || '无'),
          this.buildXmlBlock('user_query', request.question),
        ],
      },
    ];
  }

  private buildMessages(history: ChatMessageRecord[], currentInput: LlmMessageContent[]): LlmMessage[] {
    const messages: LlmMessage[] = history.slice(-8).map((message) => ({
      role: message.role,
      content: message.role === 'assistant' ? stripAssistantReferenceLabels(message.content) : message.content,
    }));
    messages.push({ role: 'user', content: currentInput });
    return messages;
  }

  private buildXmlBlock(tag: PromptXmlTag, value: string): LlmMessageContent {
    return {
      type: 'text',
      text: buildPromptXml(tag, value, { escapeContent: true }),
    };
  }

  private result(
    answer: string,
    context: TopicRagContext,
    mode: 'direct' | 'multi_role',
    roles: TopicRoleResult[],
    selectedSkillIds: string[],
    roleDurationMs?: number,
  ): TopicAnswerResult {
    return {
      answer,
      citations: context.citations,
      contextNoteCount: context.contextNoteCount,
      chatArchiveTopicCount: context.chatArchiveTopicCount,
      chatArchiveReferences: context.chatArchiveReferences,
      mode,
      roles,
      roleDurationMs,
      selectedSkillIds,
    };
  }
}
