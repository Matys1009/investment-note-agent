import React, { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Zap,
  ChevronDown,
  Plus,
  Send,
  X as XIcon,
  Loader2,
  Atom,
  Check,
  Sparkles,
  AudioLines,
  Copy,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Skill, fetchSkills } from '../api/skills';
import { listResearchTopics, type ResearchTopic } from '../api/research-topics';
import { ChatArchiveReference, ChatCitation, ChatCitationChunk, ChatMemoryChange, ChatMessage, ChatScopeSourceType, ChatSessionMessagesResponse, TopicFinancialSkillDefinition, TopicRoleDefinition, TopicSuggestion, createChatSession, getChatMessages, streamChatMessage } from '../api/chat';
import { createNoteFromAssistantAnswer, fetchNote, Note } from '../api/notes';
import { Markdown } from './Markdown';
import { StructuredAnswer } from './StructuredAnswer';
import { ScopeSheet } from './ScopeSheet';
import { TopicParticipantPicker, type TopicParticipantOption } from './TopicParticipantPicker';
import {
  clearAssistantSnapshot,
  clearResumeSessionId,
  getAssistantSnapshot,
  getResumeSessionId,
  isFullPageAssistantStreaming,
  isSheetAssistantStreamingHandoff,
  markReturnToChat,
  registerAssistantStreamStopper,
  setAssistantSnapshot,
  setResumeSessionId,
  setSheetAssistantStreamingHandoff,
  stopActiveAssistantStream,
  subscribeAssistantSnapshot,
} from '../utils/chunk-jump';
import { computeBeijingPresetRange, formatUpdatedDateLabel } from '../utils/time';
import { findNoteChunk, isSameChunk, splitMarkdownByChunks } from '../utils/note-chunks';
import { buildNotePreview } from '../utils/note-preview';
import {
  NOTE_CITATION_LABEL_PATTERN_SOURCE,
  REFERENCE_LABEL_PATTERN_SOURCE,
  stripReferenceLabels,
} from '../utils/citations';
import {
  beginMobileKeyboardViewportSession,
  clampSheetHeight,
  focusWithoutViewportScroll,
  getMobileViewportHeight,
  restoreMobileViewportAfterKeyboardDismissal,
  useMobileViewportHeight,
} from '../utils/mobile-viewport';
import { usePageScrollLock } from '../utils/page-scroll-lock';
import { advanceStreamRevealCredit } from '../utils/stream-reveal';
import { routes } from '../routes';
import { setLastInvestmentAssistantModeGeneral } from '../utils/research-topic-chat-state';
import { FINANCIAL_SKILL_AVATARS, RESEARCH_ROLE_AVATARS } from '../utils/role-avatars';
import investmentAssistantAvatar from '../assets/investment-assistant-avatar.png';
import { usePressToTalkAsr } from '../hooks/usePressToTalkAsr';

interface InvestmentAssistantSheetProps {
  open: boolean;
  fullscreen?: boolean;
  onClose: () => void;
  onOpenTopic?: (topicId: string, topic?: ResearchTopic) => void;
  embeddedSurface?: ReactNode;
  embeddedSurfaceActive?: boolean;
  onEmbeddedSurfaceClose?: () => void;
  continuingFlow?: boolean;
  initialInput?: string;
  autoSendInitialInput?: boolean;
  startNewSession?: boolean;
  scopeStorageKey?: string;
  resumeSessionId?: string;
}

interface InvestmentAssistantPanelProps {
  active: boolean;
  initialInput?: string;
  autoSendInitialInput?: boolean;
  startNewSession?: boolean;
  resumeSessionId?: string;
  focusMessageId?: string;
  scopeStorageKey: string;
  initialSnapshot?: InvestmentAssistantSnapshot;
  externalSnapshot?: InvestmentAssistantSnapshot;
  onSnapshotChange?: (snapshot: InvestmentAssistantSnapshot) => void;
  onOpenTopic?: (topicId: string, snapshot: InvestmentAssistantSnapshot, topic?: ResearchTopic) => void;
  onOpenTopicNotes?: (topicId: string, snapshot: InvestmentAssistantSnapshot) => void;
  onClearTopic?: () => void;
  onInputFocusChange?: (focused: boolean, focusViewportHeight?: number) => void;
  savedNoteReturnSurface?: 'page' | 'sheet';
  topicId?: string;
  topicName?: string;
  topicTags?: string[];
  welcomeContent?: ReactNode | ((onSelect: (text: string) => void) => ReactNode);
  inputPlaceholder?: string;
  header: ReactNode | ((actions: {
    openNewSession: () => void;
    isSending: boolean;
    isStreaming: boolean;
    snapshot: InvestmentAssistantSnapshot;
  }) => ReactNode);
}

type RagProgressStatus = '理解问题中' | '查找笔记中' | '查找历史对话中' | '阅读笔记中' | '选择回答方式中' | '多角色分析中' | '综合各视角生成回答中' | '思考中' | '生成回答中' | '利用投资技能生成回答中' | '回答已完成';

type RagProgressNodeAction = 'openRecall';

interface RagProgressNode {
  key: string;
  label: string;
  action?: RagProgressNodeAction;
}

interface StreamDonePayload {
  message: ChatMessage;
  durationMs?: number;
}

function isChatSessionNotFoundError(error: unknown): boolean {
  return error instanceof Error && /^404(?:\s|:|$)/.test(error.message);
}

function areAssistantSnapshotsEqual(
  left: InvestmentAssistantSnapshot | undefined,
  right: InvestmentAssistantSnapshot | undefined,
): boolean {
  if (left === right) return true;
  return JSON.stringify(left) === JSON.stringify(right);
}

export interface LocalMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: ChatCitation[];
  streaming?: boolean;
  progressStatus?: RagProgressStatus;
  skillName?: string;
  durationMs?: number;
  recallCount?: number;
  contextNoteCount?: number;
  chatArchiveTriggered?: boolean;
  chatArchiveTopicCount?: number;
  chatArchiveReferences?: ChatArchiveReference[];
  progressNodes?: RagProgressNode[];
  activeProgressNodes?: RagProgressNode[];
  progressExpanded?: boolean;
  deepThink?: boolean;
  thinkingContent?: string;
  thinkingExpanded?: boolean;
  thinkingStartedAt?: number;
  thinkingDurationMs?: number;
  saveNoteStatus?: 'saving' | 'saved' | 'error';
  savedNoteId?: string;
  saveNoteError?: string;
  memoryChanges?: ChatMemoryChange[];
  memoryChangesRevealPending?: boolean;
  memoryChangesRevealToken?: number;
  topicAnalysisMode?: 'direct' | 'multi_role';
  topicRoleCards?: TopicRoleCard[];
  topicRoleDurationMs?: number;
  topicSuggestions?: TopicSuggestion[];
  topicRolesExpanded?: boolean;
  roleProgressExpanded?: boolean;
  feedback?: 'like' | 'dislike';
}

export interface TopicRoleCard {
  roleId: string;
  displayName: string;
  description: string;
  status: 'waiting' | 'running' | 'done' | 'error';
  phase?: 'thinking' | 'answering';
  content: string;
  thinkingContent?: string;
  thinkingExpanded?: boolean;
  topicRoleExpanded?: boolean;
  thinkingTokens?: number;
  outputTokens?: number;
  error?: string;
}

function getTopicRoleDisplayName(card: Pick<TopicRoleCard, 'displayName'>): string {
  return card.displayName.replace(/^投资技能\s*·\s*/, '').trim();
}

function getTopicRoleAvatar(card: Pick<TopicRoleCard, 'roleId' | 'displayName'>): string | undefined {
  const roleAvatar = RESEARCH_ROLE_AVATARS[card.roleId];
  if (roleAvatar) return roleAvatar;

  return FINANCIAL_SKILL_AVATARS[getTopicRoleDisplayName(card)];
}

function getFinancialSkillAvatar(skill: Pick<Skill, 'name'>): string | undefined {
  return FINANCIAL_SKILL_AVATARS[skill.name];
}

function getResearchRoleAvatar(role: Pick<TopicParticipantOption, 'id'>): string | undefined {
  return RESEARCH_ROLE_AVATARS[role.id];
}

export interface SelectedNote {
  id: string;
  title: string;
}

export type ScopeMode = 'notes' | 'filter';

export type ScopeDatePreset = 'any' | '3d' | '7d' | '30d' | '6m' | '1y';

type ScopeFilterDimension = 'title' | 'tags' | 'date';

export const SCOPE_TAG_OPTIONS = ['新能源', '半导体', '投资', '宏观'];

export const SCOPE_DATE_PRESETS: { value: ScopeDatePreset; label: string }[] = [
  { value: 'any', label: '不限' },
  { value: '3d', label: '近3天' },
  { value: '7d', label: '近7天' },
  { value: '30d', label: '近30天' },
  { value: '6m', label: '近半年' },
  { value: '1y', label: '近一年' },
];

export interface ScopeSelection {
  mode: ScopeMode;
  noteIds: string[];
  noteTitles: string[];
  title?: string;
  tags: string[];
  datePreset: ScopeDatePreset;
  updatedAtStart?: string;
  updatedAtEnd?: string;
  sourceTypes: ChatScopeSourceType[];
  shouldOpen?: boolean;
  updatedAt?: number;
}

export const INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY = 'investmentAssistantScopeSelectionV2';
export const INVESTMENT_ASSISTANT_SHEET_SCOPE_STORAGE_KEY = INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY;
export const INVESTMENT_ASSISTANT_PAGE_SCOPE_STORAGE_KEY = INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY;
export const INVESTMENT_ASSISTANT_LEGACY_SCOPE_STORAGE_KEYS = [
  'investmentAssistantSheetScopeSelection',
  'investmentAssistantPageScopeSelection',
  'investmentAssistantScopeSelection',
];
export interface InvestmentAssistantSnapshot {
  topicId?: string;
  sessionId?: string;
  messages: LocalMessage[];
  input: string;
  deepThink: boolean;
  selectedSkill: Skill | null;
  selectedSkills?: Skill[];
  topicRoleAutoRecommend?: boolean;
  selectedTopicRoleIds?: string[];
  scopeSelection: ScopeSelection;
  lastQuestion: string | null;
  sending: boolean;
  scrollTop?: number;
}

const DEFAULT_SCOPE_SELECTION: ScopeSelection = {
  mode: 'notes',
  noteIds: [],
  noteTitles: [],
  tags: [],
  datePreset: 'any',
  sourceTypes: ['user', 'imported'],
};

const EMPTY_FILTER_SCOPE: Pick<ScopeSelection, 'title' | 'tags' | 'datePreset' | 'updatedAtStart' | 'updatedAtEnd' | 'sourceTypes'> = {
  title: undefined,
  tags: [],
  datePreset: 'any',
  updatedAtStart: undefined,
  updatedAtEnd: undefined,
  sourceTypes: ['user', 'imported'],
};

const EMPTY_NOTES_SCOPE: Pick<ScopeSelection, 'noteIds' | 'noteTitles'> = {
  noteIds: [],
  noteTitles: [],
};
const EMPTY_TOPIC_TAGS: string[] = [];

function getMetadataCitations(metadata: unknown): ChatCitation[] | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const citations = (metadata as { citations?: unknown }).citations;
  return Array.isArray(citations) ? citations as ChatCitation[] : undefined;
}

function getMetadataChatArchiveReferences(metadata: unknown): ChatArchiveReference[] | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const references = (metadata as { chatArchiveReferences?: unknown }).chatArchiveReferences;
  return Array.isArray(references) ? references as ChatArchiveReference[] : undefined;
}

function getMetadataTopicSuggestions(metadata: unknown): TopicSuggestion[] | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const suggestions = (metadata as { topicSuggestions?: unknown }).topicSuggestions;
  if (!Array.isArray(suggestions)) return undefined;
  const validSuggestions = suggestions.filter((item): item is TopicSuggestion => {
    if (!item || typeof item !== 'object') return false;
    const candidate = item as Partial<TopicSuggestion>;
    return typeof candidate.topicId === 'string'
      && typeof candidate.name === 'string'
      && Array.isArray(candidate.tags)
      && candidate.tags.every((tag) => typeof tag === 'string');
  });
  return validSuggestions.length > 0 ? validSuggestions : undefined;
}

function getMetadataDurationMs(metadata: unknown): number | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const durationMs = (metadata as { durationMs?: unknown }).durationMs;
  return typeof durationMs === 'number' ? durationMs : undefined;
}

function getMetadataNumber(metadata: unknown, key: string): number | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === 'number' ? value : undefined;
}

function getMetadataBoolean(metadata: unknown, key: string): boolean | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === 'boolean' ? value : undefined;
}

function getMetadataString(metadata: unknown, key: string): string | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

function getMetadataMemoryChanges(metadata: unknown): ChatMemoryChange[] | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const memoryExtraction = (metadata as { memoryExtraction?: unknown }).memoryExtraction;
  if (!memoryExtraction || typeof memoryExtraction !== 'object') return undefined;
  const changes = (memoryExtraction as { changes?: unknown }).changes;
  if (!Array.isArray(changes)) return undefined;

  const validChanges = changes.filter((change): change is ChatMemoryChange => {
    if (!change || typeof change !== 'object') return false;
    const candidate = change as Partial<ChatMemoryChange>;
    return (
      (candidate.operation === 'add' || candidate.operation === 'update' || candidate.operation === 'delete')
      && typeof candidate.category === 'string'
      && typeof candidate.content === 'string'
      && (candidate.previousContent === undefined || typeof candidate.previousContent === 'string')
    );
  });
  return validChanges.length > 0 ? validChanges : undefined;
}

function getMetadataTopicAnalysis(metadata: unknown): Pick<LocalMessage, 'topicAnalysisMode' | 'topicRoleCards' | 'topicRoleDurationMs'> {
  if (!metadata || typeof metadata !== 'object') return {};
  const analysis = (metadata as { topicAnalysis?: unknown }).topicAnalysis;
  if (!analysis || typeof analysis !== 'object') return {};
  const value = analysis as { mode?: unknown; roles?: unknown; roleDurationMs?: unknown };
  const mode = value.mode === 'direct' || value.mode === 'multi_role' ? value.mode : undefined;
  const roles = Array.isArray(value.roles) ? value.roles.flatMap((item): TopicRoleCard[] => {
    if (!item || typeof item !== 'object') return [];
    const role = item as Record<string, unknown>;
    if (typeof role.roleId !== 'string' || typeof role.displayName !== 'string') return [];
    const content = typeof role.content === 'string' ? role.content : '';
    const thinkingContent = typeof role.thinkingContent === 'string' ? role.thinkingContent : undefined;
    return [{
      roleId: role.roleId,
      displayName: role.displayName,
      description: typeof role.description === 'string' ? role.description : '',
      status: role.status === 'error' ? 'error' : 'done',
      content,
      thinkingContent,
      thinkingExpanded: false,
      topicRoleExpanded: false,
      thinkingTokens: estimateOutputTokenCount(thinkingContent),
      outputTokens: estimateOutputTokenCount(content),
      error: typeof role.error === 'string' ? role.error : undefined,
    }];
  }) : undefined;
  return {
    topicAnalysisMode: mode,
    topicRoleCards: roles,
    topicRoleDurationMs: typeof value.roleDurationMs === 'number' ? value.roleDurationMs : undefined,
  };
}

function formatMemoryChange(change: ChatMemoryChange): string {
  if (change.operation === 'add') return `新增记忆：${change.content}`;
  if (change.operation === 'delete') return `删除记忆：${change.content}`;
  return `更新记忆：${change.content}`;
}

function getTopicRoleGroupState(cards: TopicRoleCard[]): 'running' | 'done' | 'partial' {
  if (cards.some((card) => card.status === 'waiting' || card.status === 'running')) return 'running';
  if (cards.some((card) => card.status === 'error')) return 'partial';
  return 'done';
}

function formatTopicRoleGroupCaption(cards: TopicRoleCard[], durationMs?: number): string {
  const completedCount = cards.filter((card) => card.status === 'done').length;
  const failedCount = cards.filter((card) => card.status === 'error').length;
  if (failedCount > 0 && completedCount + failedCount === cards.length) {
    const duration = typeof durationMs === 'number' ? ` · 用时 ${formatDuration(durationMs)}` : '';
    return `${completedCount}个完成，${failedCount}个未完成${duration}`;
  }
  const duration = completedCount === cards.length && typeof durationMs === 'number'
    ? ` · 用时 ${formatDuration(durationMs)}`
    : '';
  return `${completedCount}/${cards.length}角色已完成${duration}`;
}

function estimateOutputTokenCount(...parts: Array<string | undefined>): number {
  const text = parts.filter(Boolean).join('');
  if (!text) return 0;
  const cjkCount = text.match(/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g)?.length ?? 0;
  const nonCjk = text.replace(/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g, ' ');
  const otherTokens = nonCjk.match(/[A-Za-z0-9]+|[^\sA-Za-z0-9]/gu) ?? [];
  return cjkCount + otherTokens.reduce((total, token) => (
    total + (/^[A-Za-z0-9]+$/.test(token) ? Math.max(1, Math.ceil(token.length / 4)) : 1)
  ), 0);
}

function formatCharacterCount(tokenCount: number): string {
  return `${Math.round(Math.max(0, tokenCount) * 0.83)} 字`;
}

function appendProgressNode(message: LocalMessage, node: RagProgressNode): LocalMessage {
  if (message.progressNodes?.some((item) => item.key === node.key)) return message;
  return { ...message, progressNodes: [...message.progressNodes ?? [], node] };
}

function appendProgressNodes(message: LocalMessage, nodes: RagProgressNode[]): LocalMessage {
  return nodes.reduce((nextMessage, node) => appendProgressNode(nextMessage, node), message);
}

function getMessageActiveProgressNodes(message: LocalMessage): RagProgressNode[] {
  if (message.activeProgressNodes) return message.activeProgressNodes;
  const fallback = message.progressStatus && message.progressStatus !== '回答已完成'
    ? getActiveProgressNode(message.progressStatus, message.skillName)
    : null;
  return fallback ? [fallback] : [];
}

function upsertActiveProgressNode(message: LocalMessage, node: RagProgressNode): LocalMessage {
  const activeNodes = getMessageActiveProgressNodes(message);
  const existingIndex = activeNodes.findIndex((item) => item.key === node.key);
  return {
    ...message,
    activeProgressNodes: existingIndex >= 0
      ? activeNodes.map((item, index) => index === existingIndex ? node : item)
      : [...activeNodes, node],
  };
}

function removeActiveProgressNode(message: LocalMessage, key: string): LocalMessage {
  return {
    ...message,
    activeProgressNodes: getMessageActiveProgressNodes(message).filter((node) => node.key !== key),
  };
}

function replaceActiveProgressNodes(message: LocalMessage, nodes: RagProgressNode[]): LocalMessage {
  return { ...message, activeProgressNodes: nodes };
}

function formatRetrievalLabel(message: Pick<LocalMessage, 'contextNoteCount' | 'recallCount' | 'citations'>): string {
  const contextNoteCount = message.contextNoteCount ?? message.recallCount ?? message.citations?.length ?? 0;
  return `已找到 ${contextNoteCount} 篇笔记`;
}

function getAnswerSourceCount(message: Pick<LocalMessage, 'citations' | 'chatArchiveReferences'>): number {
  return (message.citations?.length ?? 0) + (message.chatArchiveReferences?.length ?? 0);
}

function formatChatArchiveLabel(message: Pick<LocalMessage, 'chatArchiveTopicCount'>): string {
  const topicCount = message.chatArchiveTopicCount ?? 0;
  return `已找到 ${topicCount} 轮相关对话主题`;
}

function getTopicRoleProgress(cards: TopicRoleCard[] | undefined): {
  total: number;
  completed: number;
  failed: number;
} {
  const roles = cards ?? [];
  return {
    total: roles.length,
    completed: roles.filter((card) => card.status === 'done').length,
    failed: roles.filter((card) => card.status === 'error').length,
  };
}

function formatAnswerModeLabel(message: Pick<LocalMessage, 'topicAnalysisMode' | 'topicRoleCards'>): string {
  if (message.topicAnalysisMode !== 'multi_role') return '回答方式：直接回答';
  const { total } = getTopicRoleProgress(message.topicRoleCards);
  return total > 0 ? `已启用多视角分析 · ${total} 个视角` : '已启用多视角分析';
}

function formatRoleProgressLabel(cards: TopicRoleCard[] | undefined, finished = false): string {
  const { total, completed, failed } = getTopicRoleProgress(cards);
  if (finished) {
    if (failed > 0) return `多视角分析结束 · ${completed}/${total} 完成`;
    return `多视角分析完成 · ${completed}/${total}`;
  }
  return `多视角分析中 · ${completed}/${total}`;
}

function buildCompletedProgressNodes(
  message: Pick<LocalMessage, 'contextNoteCount' | 'recallCount' | 'citations' | 'chatArchiveTriggered' | 'chatArchiveTopicCount' | 'chatArchiveReferences' | 'topicAnalysisMode' | 'topicRoleCards'>,
  deepThink?: boolean,
): RagProgressNode[] {
  const answerNodes: RagProgressNode[] = message.topicAnalysisMode === 'multi_role'
    ? [
        { key: 'answerMode', label: formatAnswerModeLabel(message) },
        { key: 'roles', label: formatRoleProgressLabel(message.topicRoleCards, true) },
        { key: 'synthesis', label: '已综合各视角并生成回答' },
      ]
    : message.topicAnalysisMode === 'direct'
      ? [
          { key: 'answerMode', label: formatAnswerModeLabel(message) },
          ...(deepThink ? [{ key: 'thinking', label: '思考完成' }] : []),
          { key: 'answering', label: '已回答完成' },
        ]
      : [
          ...(deepThink ? [{ key: 'thinking', label: '思考完成' }] : []),
          { key: 'answering', label: '已回答完成' },
        ];
  return [
    { key: 'planning', label: '理解问题完成' },
    { key: 'retrieval', label: formatRetrievalLabel(message), action: 'openRecall' },
    ...((message.chatArchiveTopicCount ?? 0) > 0
      ? [{
          key: 'chatArchive',
          label: formatChatArchiveLabel(message),
        }] as RagProgressNode[]
      : []),
    { key: 'reading', label: '阅读笔记完成' },
    ...answerNodes,
  ];
}

function getAnsweringStatus(skillName?: string): RagProgressStatus {
  return skillName ? '利用投资技能生成回答中' : '生成回答中';
}

function getCompletedProgressNode(key: string, message: LocalMessage): RagProgressNode {
  if (key === 'planning') return { key, label: '理解问题完成' };
  if (key === 'retrieval') return { key, label: formatRetrievalLabel(message), action: 'openRecall' };
  if (key === 'chatArchive') {
    return {
      key,
      label: formatChatArchiveLabel(message),
    };
  }
  if (key === 'reading') return { key, label: '阅读笔记完成' };
  if (key === 'answerMode') return { key, label: formatAnswerModeLabel(message) };
  if (key === 'roles') return { key, label: formatRoleProgressLabel(message.topicRoleCards, true) };
  if (key === 'synthesis') return { key, label: '已综合各视角并生成回答' };
  if (key === 'skill') return { key, label: `加载${message.skillName ?? '投资'}技能完成` };
  if (key === 'thinking') return { key, label: '思考完成' };
  if (key === 'answering') {
    const duration = typeof message.durationMs === 'number' ? ` 用时 ${formatDuration(message.durationMs)}` : '';
    return { key, label: `已回答完成${duration}` };
  }
  return { key, label: key };
}

function getActiveProgressNode(status: RagProgressStatus, skillName?: string): RagProgressNode | null {
  if (status === '理解问题中') return { key: 'planning', label: '理解问题中' };
  if (status === '查找笔记中') return { key: 'retrieval', label: '查找笔记中' };
  if (status === '查找历史对话中') return { key: 'chatArchive', label: '查找历史对话中' };
  if (status === '阅读笔记中') return { key: 'reading', label: '阅读笔记中' };
  if (status === '选择回答方式中') return { key: 'answerMode', label: '正在选择回答方式' };
  if (status === '多角色分析中') return { key: 'roles', label: '多角色分析中' };
  if (status === '综合各视角生成回答中') return { key: 'synthesis', label: '综合各视角生成回答中' };
  if (status === '思考中') return { key: 'thinking', label: '思考中' };
  if (status === '生成回答中') return { key: 'answering', label: '生成回答中' };
  if (status === '利用投资技能生成回答中') return { key: 'answering', label: `利用${skillName ?? '投资'}技能生成回答中` };
  return null;
}

function getProgressFlowNodes(message: LocalMessage): Array<RagProgressNode & { current?: boolean }> {
  const activeNodes = getMessageActiveProgressNodes(message);
  const activeKeys = new Set(activeNodes.map((node) => node.key));
  const completedNodes = [...message.progressNodes ?? []]
    .filter((node) => !activeKeys.has(node.key)
      && (node.key !== 'chatArchive' || (message.chatArchiveTopicCount ?? 0) > 0))
    .map((node) => getCompletedProgressNode(node.key, message));
  const order = ['planning', 'retrieval', 'chatArchive', 'reading', 'answerMode', 'roles', 'synthesis', 'skill', 'thinking', 'answering'];
  return [
    ...completedNodes,
    ...activeNodes.map((node) => ({ ...node, current: true })),
  ].sort((left, right) => order.indexOf(left.key) - order.indexOf(right.key));
}

function hasStartedAnswerGeneration(status?: RagProgressStatus): boolean {
  return status === '思考中'
    || status === '综合各视角生成回答中'
    || status === '生成回答中'
    || status === '利用投资技能生成回答中'
    || status === '回答已完成';
}

function hasThinkingOutput(message: LocalMessage): boolean {
  return Boolean(message.thinkingContent) || typeof message.thinkingStartedAt === 'number';
}

function toLocalMessage(message: ChatMessage): LocalMessage | null {
  if (message.role !== 'user' && message.role !== 'assistant') return null;
  const citations = getMetadataCitations(message.metadata);
  const recallCount = message.role === 'assistant' ? citations?.length ?? 0 : undefined;
  const contextNoteCount = getMetadataNumber(message.metadata, 'contextNoteCount');
  const chatArchiveTriggered = getMetadataBoolean(message.metadata, 'chatArchiveTriggered');
  const chatArchiveTopicCount = getMetadataNumber(message.metadata, 'chatArchiveTopicCount');
  const chatArchiveReferences = getMetadataChatArchiveReferences(message.metadata);
  const topicSuggestions = message.role === 'assistant' ? getMetadataTopicSuggestions(message.metadata) : undefined;
  const thinkingContent = message.role === 'assistant' ? getMetadataString(message.metadata, 'thinkingContent') : undefined;
  const savedNoteId = message.role === 'assistant' ? getMetadataString(message.metadata, 'savedNoteId') : undefined;
  const deepThink = getMetadataBoolean(message.metadata, 'deepThink') ?? Boolean(thinkingContent);
  const progressSummary = {
    recallCount,
    citations,
    contextNoteCount,
    chatArchiveTriggered,
    chatArchiveTopicCount,
    chatArchiveReferences,
    topicSuggestions,
  };
  const topicAnalysis = getMetadataTopicAnalysis(message.metadata);
  const completedProgressSummary = {
    ...progressSummary,
    ...topicAnalysis,
  };
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    citations,
    deepThink,
    thinkingContent,
    thinkingDurationMs: message.role === 'assistant' ? getMetadataNumber(message.metadata, 'thinkingDurationMs') : undefined,
    saveNoteStatus: savedNoteId ? 'saved' : undefined,
    savedNoteId,
    memoryChanges: message.role === 'assistant' ? getMetadataMemoryChanges(message.metadata) : undefined,
    ...topicAnalysis,
    progressStatus: message.role === 'assistant' ? '回答已完成' : undefined,
    durationMs: getMetadataDurationMs(message.metadata),
    recallCount,
    contextNoteCount,
    chatArchiveTriggered,
    chatArchiveTopicCount,
    chatArchiveReferences,
    topicSuggestions,
    progressNodes: typeof recallCount === 'number' ? buildCompletedProgressNodes(completedProgressSummary, deepThink) : undefined,
    progressExpanded: true,
    roleProgressExpanded: false,
  };
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} 毫秒`;
  return `${Math.round(ms / 1000)} 秒`;
}

function formatThinkingSeconds(ms: number): string {
  return `${Math.max(1, Math.round(ms / 1000))} 秒`;
}

function getTextSegments(source: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new (Intl as typeof Intl & {
      Segmenter: new (locale: string, options: { granularity: 'grapheme' }) => {
        segment: (input: string) => Iterable<{ segment: string }>;
      };
    }).Segmenter('zh', { granularity: 'grapheme' });
    return Array.from(segmenter.segment(source), (part) => part.segment);
  }
  return Array.from(source);
}

function countMatches(source: string, pattern: RegExp): number {
  return source.match(pattern)?.length ?? 0;
}

function getProtectedMarkdownTokenEnd(source: string, index: number): number | null {
  const protectedPatterns = [
    /!?\[[^\]\n]+\]\([^\)\n]+\)/g,
    new RegExp(`${NOTE_CITATION_LABEL_PATTERN_SOURCE}《[^》]+》`, 'gi'),
    new RegExp(REFERENCE_LABEL_PATTERN_SOURCE, 'gi'),
    /<br\s*\/?\s*>/gi,
  ];

  for (const pattern of protectedPatterns) {
    pattern.lastIndex = 0;
    let match = pattern.exec(source);
    while (match) {
      const start = match.index;
      const end = start + match[0].length;
      if (index > start && index < end) return end;
      match = pattern.exec(source);
    }
  }

  return null;
}

function hasUnsafeMarkdownTail(prefix: string): boolean {
  const lastLine = prefix.slice(prefix.lastIndexOf('\n') + 1);
  const withoutFences = prefix.replace(/^```.*$/gm, '');

  return countMatches(prefix, /^```/gm) % 2 === 1
    || countMatches(withoutFences, /(?<!`)`(?!`)/g) % 2 === 1
    || countMatches(prefix, /\*\*/g) % 2 === 1
    || countMatches(prefix, /__/g) % 2 === 1
    || countMatches(prefix, /~~/g) % 2 === 1
    || /<[^>\n]*$/i.test(prefix)
    || /!?\[[^\]\n]*$/.test(prefix)
    || /!?\[[^\]\n]+\]\([^\)\n]*$/.test(prefix)
    || /(?:\[|【|［)\s*(?:[CＣｃ]\s*)?[0-9０-９]+(?:\s*[-‐‑‒–—−－]\s*[0-9０-９]*)?\s*$/.test(prefix)
    || /(?:\[\s*[0-9０-９]+\s*\]|【\s*[0-9０-９]+\s*】|［\s*[0-9０-９]+\s*］)《[^》]*$/.test(prefix)
    || (lastLine.includes('|') && !prefix.endsWith('\n'));
}

function computeNextSafeMarkdownLength(source: string, currentLength: number, allowEnd = false): number {
  if (currentLength >= source.length) return currentLength;

  const remaining = source.slice(currentLength);
  const segments = getTextSegments(remaining);
  let nextLength = currentLength;
  for (const segment of segments) {
    nextLength += segment.length;
    const protectedEnd = getProtectedMarkdownTokenEnd(source, nextLength);
    if (protectedEnd !== null) {
      nextLength = protectedEnd;
    }
    if (allowEnd && nextLength >= source.length) return source.length;
    if (!hasUnsafeMarkdownTail(source.slice(0, nextLength))) return nextLength;
  }

  return allowEnd ? source.length : currentLength;
}

function readScopeSelection(scopeStorageKey: string): ScopeSelection {
  const storageKeys = [scopeStorageKey, ...INVESTMENT_ASSISTANT_LEGACY_SCOPE_STORAGE_KEYS.filter((key) => key !== scopeStorageKey)];
  const sourceKey = storageKeys.find((key) => sessionStorage.getItem(key));
  const stored = sourceKey ? sessionStorage.getItem(sourceKey) : null;
  if (!stored) return DEFAULT_SCOPE_SELECTION;
  try {
    const parsed = JSON.parse(stored) as Partial<ScopeSelection>;
    const noteIds = Array.isArray(parsed.noteIds) ? parsed.noteIds.map(String) : [];
    const noteTitles = Array.isArray(parsed.noteTitles) ? parsed.noteTitles.map(String) : [];
    const sourceTypes = Array.isArray(parsed.sourceTypes)
      ? parsed.sourceTypes.filter((item): item is ChatScopeSourceType => item === 'user' || item === 'imported')
      : DEFAULT_SCOPE_SELECTION.sourceTypes;
    const tags = Array.isArray(parsed.tags) ? parsed.tags.map(String).filter(Boolean) : [];
    const hasSelectedNotes = noteIds.length > 0;
    const selection: ScopeSelection = {
      mode: hasSelectedNotes ? 'notes' : parsed.mode === 'filter' ? 'filter' : 'notes',
      noteIds,
      noteTitles,
      title: hasSelectedNotes ? undefined : typeof parsed.title === 'string' ? parsed.title : undefined,
      tags: hasSelectedNotes ? [] : tags,
      datePreset: hasSelectedNotes
        ? 'any'
        : typeof parsed.datePreset === 'string' &&
          ['3d', '7d', '30d', '6m', '1y'].includes(parsed.datePreset)
            ? parsed.datePreset
            : 'any',
      updatedAtStart: hasSelectedNotes ? undefined : typeof parsed.updatedAtStart === 'string' ? parsed.updatedAtStart : undefined,
      updatedAtEnd: hasSelectedNotes ? undefined : typeof parsed.updatedAtEnd === 'string' ? parsed.updatedAtEnd : undefined,
      sourceTypes: hasSelectedNotes ? DEFAULT_SCOPE_SELECTION.sourceTypes : sourceTypes,
      shouldOpen: parsed.shouldOpen,
      updatedAt: parsed.updatedAt,
    };
    if (sourceKey !== scopeStorageKey || hasSelectedNotes) {
      writeScopeSelection(scopeStorageKey, selection);
    }
    return selection;
  } catch {
    sessionStorage.removeItem(scopeStorageKey);
    INVESTMENT_ASSISTANT_LEGACY_SCOPE_STORAGE_KEYS.forEach((key) => sessionStorage.removeItem(key));
    return DEFAULT_SCOPE_SELECTION;
  }
}

export function writeScopeSelection(scopeStorageKey: string, selection: ScopeSelection) {
  sessionStorage.setItem(scopeStorageKey, JSON.stringify({
    ...selection,
    updatedAt: Date.now(),
  }));
}

function notesFromSelection(selection: ScopeSelection): SelectedNote[] {
  return selection.noteIds.map((id, index) => ({
    id,
    title: selection.noteTitles[index] || id,
  }));
}

function isDefaultSourceTypes(sourceTypes: ChatScopeSourceType[]): boolean {
  return sourceTypes.length === 2 && sourceTypes.includes('user') && sourceTypes.includes('imported');
}

const SUGGESTIONS = [
  '帮我整理最近一周的笔记',
  '最近三天的笔记内容中有哪些值得回顾的',
];

const TOPIC_SYSTEM_ROLE_OPTIONS: TopicParticipantOption[] = [
  { id: 'industry_strategist', name: '产业策略师' },
  { id: 'signal_chief', name: '信号派首席' },
  { id: 'valuation_analyst', name: '估值分析师' },
  { id: 'financial_report_analyst', name: '财报研究员' },
  { id: 'short_term_trader', name: '短线冲浪手' },
  { id: 'contrarian_investor', name: '逆向投资人' },
];

// Keep streamed Markdown below the point where repeated parsing, wrapping and
// bottom-follow scrolling becomes visually noisy on mobile screens.
const STREAM_REVEAL_INTERVAL_MS = 50;
const COMPOSER_LINE_HEIGHT_PX = 24;
const COMPOSER_MAX_VISIBLE_LINES = 3;
const STREAM_REVEAL_RATES = {
  normal: 30,
  mediumBacklog: 36,
  highBacklog: 60,
  completed: 180,
} as const;
const SCROLL_BOTTOM_EPSILON_PX = 2;

function resizeComposerInput(element: HTMLTextAreaElement): void {
  const maxHeight = COMPOSER_LINE_HEIGHT_PX * COMPOSER_MAX_VISIBLE_LINES;
  element.style.height = `${COMPOSER_LINE_HEIGHT_PX}px`;
  const contentHeight = Math.max(COMPOSER_LINE_HEIGHT_PX, element.scrollHeight);
  element.style.height = `${Math.min(contentHeight, maxHeight)}px`;
  element.style.overflowY = contentHeight > maxHeight ? 'auto' : 'hidden';
}

function KeyboardGridIcon() {
  return (
    <svg className="investment-assistant-keyboard-grid-icon" viewBox="0 0 20 20" aria-hidden="true">
      {[5, 9, 13].flatMap((y) => [5, 10, 15].map((x) => (
        <rect key={`${x}-${y}`} x={x - 1.2} y={y - 1} width="2.4" height="2" rx="0.65" />
      )))}
    </svg>
  );
}

export function InvestmentAssistantPanel({ active, initialInput = '', autoSendInitialInput = false, startNewSession = false, resumeSessionId, focusMessageId, scopeStorageKey, initialSnapshot, externalSnapshot, onSnapshotChange, onOpenTopic, onOpenTopicNotes, onClearTopic, onInputFocusChange, savedNoteReturnSurface = 'sheet', topicId, topicName, topicTags = EMPTY_TOPIC_TAGS, welcomeContent, inputPlaceholder, header }: InvestmentAssistantPanelProps) {
  const [input, setInput] = useState(initialSnapshot?.input ?? '');
  const [deepThink, setDeepThink] = useState(initialSnapshot?.deepThink ?? false);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [skillPanelOpen, setSkillPanelOpen] = useState(false);
  const [topicParticipantPickerOpen, setTopicParticipantPickerOpen] = useState(false);
  const [researchTopics, setResearchTopics] = useState<ResearchTopic[]>([]);
  const [researchTopicsLoading, setResearchTopicsLoading] = useState(false);
  const [researchTopicsError, setResearchTopicsError] = useState<string | null>(null);
  const [researchTopicPanelOpen, setResearchTopicPanelOpen] = useState(false);
  const [selectedSkills, setSelectedSkills] = useState<Skill[]>(
    initialSnapshot?.selectedSkills
      ?? (initialSnapshot?.selectedSkill ? [initialSnapshot.selectedSkill] : []),
  );
  const [topicRoleAutoRecommend, setTopicRoleAutoRecommend] = useState(
    topicId ? true : (initialSnapshot?.topicRoleAutoRecommend ?? true),
  );
  const [selectedTopicRoleIds, setSelectedTopicRoleIds] = useState<string[]>(
    initialSnapshot?.selectedTopicRoleIds ?? [],
  );
  const [sessionId, setSessionId] = useState<string | undefined>(initialSnapshot?.sessionId);
  const [messages, setMessages] = useState<LocalMessage[]>(initialSnapshot?.messages ?? []);
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastQuestion, setLastQuestion] = useState<string | null>(initialSnapshot?.lastQuestion ?? null);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [scopeSelection, setScopeSelection] = useState<ScopeSelection>(initialSnapshot?.scopeSelection ?? DEFAULT_SCOPE_SELECTION);
  const [recallSheetMessageId, setRecallSheetMessageId] = useState<string | null>(null);
  const [recallNotesExpanded, setRecallNotesExpanded] = useState(false);
  const [recallArchiveExpanded, setRecallArchiveExpanded] = useState(false);
  const [selectedRecallNoteId, setSelectedRecallNoteId] = useState<string | null>(null);
  const [selectedRecallNote, setSelectedRecallNote] = useState<Note | null>(null);
  const [selectedRecallChunks, setSelectedRecallChunks] = useState<ChatCitationChunk[]>([]);
  const [selectedRecallLoading, setSelectedRecallLoading] = useState(false);
  const [selectedRecallError, setSelectedRecallError] = useState<string | null>(null);
  const [citationGroup, setCitationGroup] = useState<ChatCitation[]>([]);
  const [archiveReferenceGroup, setArchiveReferenceGroup] = useState<ChatArchiveReference[]>([]);
  const [selectedArchiveReference, setSelectedArchiveReference] = useState<ChatArchiveReference | null>(null);
  const [archiveSession, setArchiveSession] = useState<ChatSessionMessagesResponse | null>(null);
  const [archiveSessionLoading, setArchiveSessionLoading] = useState(false);
  const [archiveSessionError, setArchiveSessionError] = useState<string | null>(null);
  const [savedNoteDialogId, setSavedNoteDialogId] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [voiceMode, setVoiceMode] = useState(false);
  const [voiceCancelHint, setVoiceCancelHint] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const recallBodyRef = useRef<HTMLDivElement | null>(null);
  const archiveReferenceBodyRef = useRef<HTMLDivElement | null>(null);
  const skillPickerRef = useRef<HTMLDivElement | null>(null);
  const researchTopicPickerRef = useRef<HTMLDivElement | null>(null);
  const topicRoleCardRefs = useRef<Map<string, HTMLDetailsElement>>(new Map());
  const lastKnownScrollTopRef = useRef(initialSnapshot?.scrollTop);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const inputFocusViewportHeightRef = useRef(getMobileViewportHeight());
  const streamAbortRef = useRef<AbortController | null>(null);
  const streamRunRef = useRef(0);
  const streamRawContentRef = useRef('');
  const streamDisplayedLengthRef = useRef(0);
  const streamRevealCreditRef = useRef(0);
  const streamLastRevealAtRef = useRef<number | null>(null);
  const streamTimerRef = useRef<number | null>(null);
  const streamDonePayloadRef = useRef<StreamDonePayload | null>(null);
  const streamStopperCleanupRef = useRef<(() => void) | null>(null);
  const streamUiFlushTimerRef = useRef<number | null>(null);
  const thinkingRawContentRef = useRef('');
  const thinkingDisplayedLengthRef = useRef(0);
  const thinkingRevealCreditRef = useRef(0);
  const topicRoleDeltaBufferRef = useRef<Map<string, {
    assistantId: string;
    roleId: string;
    content: string;
    thinkingContent: string;
    replaceContent: boolean;
    replaceThinking: boolean;
  }>>(new Map());
  const topicRoleRetryingRef = useRef<Set<string>>(new Set());
  const synthesisContentStartedRef = useRef<Set<string>>(new Set());
  const manualSelectAllPendingRef = useRef(false);
  const memoryChangesRevealSequenceRef = useRef(0);
  const memoryChangesRevealRafRef = useRef<Map<number, { first: number; second?: number }>>(new Map());
  const shouldFollowScrollRef = useRef(true);
  const userRequestedScrollResumeRef = useRef(false);
  const scrollRafRef = useRef<number | null>(null);
  const lastTouchYRef = useRef<number | null>(null);
  const touchStartedWhileFollowingRef = useRef(false);
  const touchMovedRef = useRef(false);
  const recallRequestRef = useRef(0);
  const archiveRequestRef = useRef(0);
  const onSnapshotChangeRef = useRef(onSnapshotChange);
  const voicePressStartYRef = useRef<number | null>(null);
  const didRestoreSnapshotScrollRef = useRef(false);
  const autoSentInitialInputRef = useRef(false);
  const didInitializePanelRef = useRef(false);
  const didInitializeSessionRef = useRef(false);
  const focusedMessageIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const voiceAsr = usePressToTalkAsr({
    onResult: (text) => {
      setInput((current) => [current.trim(), text].filter(Boolean).join(' '));
      setVoiceMode(false);
      setVoiceCancelHint(false);
      setVoiceError(null);
    },
    onError: (message) => {
      setVoiceMode(false);
      setVoiceCancelHint(false);
      setVoiceError(message);
    },
  });

  const selectedNotes = notesFromSelection(scopeSelection);
  const recallSheetMessage = messages.find((message) => message.id === recallSheetMessageId);
  const recallCitations = recallSheetMessage?.citations ?? [];
  const recallArchiveReferences = recallSheetMessage?.chatArchiveReferences ?? [];
  const isStreaming = sending || messages.some((message) => message.streaming);
  usePageScrollLock(active && (
    recallSheetMessageId !== null
    || citationGroup.length > 0
    || selectedRecallNoteId !== null
    || archiveReferenceGroup.length > 0
    || selectedArchiveReference !== null
    || savedNoteDialogId !== null
  ));

  useEffect(() => {
    if (!skillPanelOpen) return;

    const closeSkillPanelOnOutsidePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && skillPickerRef.current?.contains(event.target)) return;
      setSkillPanelOpen(false);
    };

    document.addEventListener('pointerdown', closeSkillPanelOnOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', closeSkillPanelOnOutsidePointerDown);
  }, [skillPanelOpen]);

  useEffect(() => {
    if (!topicParticipantPickerOpen) return;

    const closeTopicParticipantPickerOnOutsidePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && skillPickerRef.current?.contains(event.target)) return;
      setTopicParticipantPickerOpen(false);
    };

    document.addEventListener('pointerdown', closeTopicParticipantPickerOnOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', closeTopicParticipantPickerOnOutsidePointerDown);
  }, [topicParticipantPickerOpen]);

  useEffect(() => {
    if (!researchTopicPanelOpen) return;

    const closeResearchTopicPanelOnOutsidePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && researchTopicPickerRef.current?.contains(event.target)) return;
      setResearchTopicPanelOpen(false);
    };

    document.addEventListener('pointerdown', closeResearchTopicPanelOnOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', closeResearchTopicPanelOnOutsidePointerDown);
  }, [researchTopicPanelOpen]);

  function clearStreamTimer() {
    if (streamTimerRef.current !== null) {
      window.clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
  }

  function clearBufferedStreamUi() {
    if (streamUiFlushTimerRef.current !== null) {
      window.clearTimeout(streamUiFlushTimerRef.current);
      streamUiFlushTimerRef.current = null;
    }
    topicRoleDeltaBufferRef.current.clear();
    topicRoleRetryingRef.current.clear();
    synthesisContentStartedRef.current.clear();
  }

  function topicRoleBufferKey(assistantId: string, roleId: string) {
    return `${assistantId}:${roleId}`;
  }

  function flushBufferedStreamUi(includeRetryingRoleKeys: ReadonlySet<string> = new Set()) {
    if (streamUiFlushTimerRef.current !== null) {
      window.clearTimeout(streamUiFlushTimerRef.current);
      streamUiFlushTimerRef.current = null;
    }

    const roleDeltas = new Map<string, {
      assistantId: string;
      roleId: string;
      content: string;
      thinkingContent: string;
      replaceContent: boolean;
      replaceThinking: boolean;
    }>();
    topicRoleDeltaBufferRef.current.forEach((entry, key) => {
      if (topicRoleRetryingRef.current.has(key) && !includeRetryingRoleKeys.has(key)) return;
      roleDeltas.set(key, entry);
      topicRoleDeltaBufferRef.current.delete(key);
    });

    if (roleDeltas.size === 0) return;

    setMessages((current) => current.map((message) => {
      if (!message.topicRoleCards?.length) return message;
      const messageRoleDeltas = new Map<string, {
        content: string;
        thinkingContent: string;
        replaceContent: boolean;
        replaceThinking: boolean;
      }>();
      roleDeltas.forEach((entry) => {
        if (entry.assistantId === message.id) {
          messageRoleDeltas.set(entry.roleId, entry);
        }
      });
      if (messageRoleDeltas.size === 0) return message;

      return {
        ...message,
        topicRoleCards: message.topicRoleCards.map((card) => {
          const entry = messageRoleDeltas.get(card.roleId);
          if (!entry) return card;
          const content = entry.content
            ? (entry.replaceContent ? entry.content : `${card.content}${entry.content}`)
            : card.content;
          const thinkingContent = entry.thinkingContent
            ? (entry.replaceThinking ? entry.thinkingContent : `${card.thinkingContent ?? ''}${entry.thinkingContent}`)
            : card.thinkingContent;
          const answerJustStarted = Boolean(entry.content) && card.phase !== 'answering';
          return {
            ...card,
            status: 'running',
            phase: entry.content ? 'answering' : 'thinking',
            content,
            thinkingContent,
            // Collapse once when answer output starts. Later answer deltas
            // must preserve a user's manual expand/collapse choice.
            thinkingExpanded: answerJustStarted ? false : (card.thinkingExpanded ?? false),
            thinkingTokens: estimateOutputTokenCount(thinkingContent),
            outputTokens: estimateOutputTokenCount(content),
          };
        }),
      };
    }));
  }

  function scheduleBufferedStreamUiFlush() {
    if (streamUiFlushTimerRef.current !== null) return;
    streamUiFlushTimerRef.current = window.setTimeout(() => {
      streamUiFlushTimerRef.current = null;
      flushBufferedStreamUi();
    }, STREAM_REVEAL_INTERVAL_MS);
  }

  function queueThinkingDelta(
    assistantId: string,
    delta: string,
    streamRun: number,
    signal: AbortSignal,
  ) {
    thinkingRawContentRef.current += delta;
    setMessages((current) => current.map((message) => {
      if (message.id !== assistantId) return message;
      const withThinking = {
        ...message,
        deepThink: true,
        thinkingExpanded: message.thinkingExpanded ?? true,
        thinkingStartedAt: message.thinkingStartedAt ?? Date.now(),
        progressStatus: '思考中' as const,
      };
      return message.topicAnalysisMode === 'multi_role'
        ? replaceActiveProgressNodes(withThinking, [{ key: 'synthesis', label: '综合各视角并深度思考中' }])
        : appendProgressNodes(
            replaceActiveProgressNodes(withThinking, [{ key: 'thinking', label: '思考中' }]),
            [
              { key: 'reading', label: '阅读笔记完成' },
              ...(message.skillName ? [{ key: 'skill', label: `加载${message.skillName}技能完成` }] : []),
            ],
          );
    }));
    startRevealTimer(assistantId, streamRun, signal);
  }

  function flushThinkingStreamUi(assistantId: string) {
    const thinkingContent = thinkingRawContentRef.current;
    if (!thinkingContent || thinkingDisplayedLengthRef.current >= thinkingContent.length) return;
    thinkingDisplayedLengthRef.current = thinkingContent.length;
    setMessages((current) => current.map((message) => message.id === assistantId
      ? {
          ...message,
          deepThink: true,
          thinkingExpanded: message.thinkingExpanded ?? true,
          thinkingStartedAt: message.thinkingStartedAt ?? Date.now(),
          thinkingContent,
        }
      : message));
  }

  function queueTopicRoleDelta(
    assistantId: string,
    roleId: string,
    content: string,
    contentType: 'thinking' | 'answering',
  ) {
    const key = topicRoleBufferKey(assistantId, roleId);
    const current = topicRoleDeltaBufferRef.current.get(key);
    const replace = topicRoleRetryingRef.current.has(key);
    topicRoleDeltaBufferRef.current.set(key, {
      assistantId,
      roleId,
      content: contentType === 'answering' ? `${current?.content ?? ''}${content}` : current?.content ?? '',
      thinkingContent: contentType === 'thinking'
        ? `${current?.thinkingContent ?? ''}${content}`
        : current?.thinkingContent ?? '',
      replaceContent: current?.replaceContent ?? replace,
      replaceThinking: current?.replaceThinking ?? replace,
    });
    if (!topicRoleRetryingRef.current.has(key)) scheduleBufferedStreamUiFlush();
  }

  function resetStreamAnimationState() {
    clearStreamTimer();
    clearBufferedStreamUi();
    streamRawContentRef.current = '';
    streamDisplayedLengthRef.current = 0;
    streamRevealCreditRef.current = 0;
    thinkingRawContentRef.current = '';
    thinkingDisplayedLengthRef.current = 0;
    thinkingRevealCreditRef.current = 0;
    streamLastRevealAtRef.current = null;
    streamDonePayloadRef.current = null;
  }

  function finalizeStreamMessage(assistantId: string) {
    const donePayload = streamDonePayloadRef.current;
    if (!donePayload) return;

    const finalContent = donePayload.message.content || streamRawContentRef.current;
    const finalCitations = getMetadataCitations(donePayload.message.metadata);
    const finalArchiveReferences = getMetadataChatArchiveReferences(donePayload.message.metadata);
    const finalTopicSuggestions = getMetadataTopicSuggestions(donePayload.message.metadata);
    setRecallSheetMessageId((current) => (current === assistantId ? donePayload.message.id : current));
    setMessages((current) => current.map((message) => {
      if (message.id !== assistantId) return message;
      const finalTopicAnalysis = getMetadataTopicAnalysis(donePayload.message.metadata);
      const finalTopicRoleCards = finalTopicAnalysis.topicRoleCards?.map((card) => {
        const streamedCard = message.topicRoleCards?.find((item) => item.roleId === card.roleId);
        return {
          ...card,
          thinkingContent: card.thinkingContent ?? streamedCard?.thinkingContent,
          thinkingExpanded: streamedCard?.thinkingExpanded ?? card.thinkingExpanded,
          topicRoleExpanded: streamedCard?.topicRoleExpanded ?? card.topicRoleExpanded,
          thinkingTokens: estimateOutputTokenCount(card.thinkingContent ?? streamedCard?.thinkingContent),
          outputTokens: estimateOutputTokenCount(card.content),
        };
      }) ?? message.topicRoleCards;
      const completedMessage = replaceActiveProgressNodes({
        ...message,
        ...finalTopicAnalysis,
        topicRoleCards: finalTopicRoleCards,
        id: donePayload.message.id,
        content: finalContent,
        thinkingContent: getMetadataString(donePayload.message.metadata, 'thinkingContent')
          ?? message.thinkingContent,
        citations: finalCitations ?? message.citations,
        chatArchiveReferences: finalArchiveReferences ?? message.chatArchiveReferences,
        topicSuggestions: finalTopicSuggestions ?? message.topicSuggestions,
        streaming: false,
        progressStatus: '回答已完成',
        durationMs: donePayload.durationMs,
        thinkingDurationMs: message.thinkingStartedAt && !message.thinkingDurationMs
          ? Date.now() - message.thinkingStartedAt
          : message.thinkingDurationMs,
      }, []);
      const topicCompletionNodes: RagProgressNode[] = completedMessage.topicAnalysisMode === 'multi_role'
        ? [
            { key: 'answerMode', label: formatAnswerModeLabel(completedMessage) },
            { key: 'roles', label: formatRoleProgressLabel(completedMessage.topicRoleCards, true) },
            { key: 'synthesis', label: '已综合各视角并生成回答' },
          ]
        : completedMessage.topicAnalysisMode === 'direct'
          ? [
              { key: 'answerMode', label: formatAnswerModeLabel(completedMessage) },
              ...(hasThinkingOutput(completedMessage) ? [{ key: 'thinking', label: '思考完成' }] : []),
              { key: 'answering', label: '已回答完成' },
            ]
          : [
              ...(completedMessage.skillName ? [{ key: 'skill', label: `加载${completedMessage.skillName}技能完成` }] : []),
              ...(hasThinkingOutput(completedMessage) ? [{ key: 'thinking', label: '思考完成' }] : []),
              { key: 'answering', label: '已回答完成' },
            ];
      return appendProgressNodes(completedMessage, [
        { key: 'reading', label: '阅读笔记完成' },
        ...topicCompletionNodes,
      ]);
    }));
    streamStopperCleanupRef.current?.();
    streamStopperCleanupRef.current = null;
    const completedController = streamAbortRef.current;
    streamAbortRef.current = null;
    setSending(false);
    resetStreamAnimationState();
    // The server has already sent the authoritative `done` payload. Do not
    // keep the composer disabled while waiting for an SSE connection or proxy
    // to close its readable stream, which can be delayed indefinitely on
    // mobile networks.
    completedController?.abort();
  }

  function toggleThinkingPanel(messageId: string) {
    setMessages((current) => current.map((message) => (
      message.id === messageId
        ? { ...message, thinkingExpanded: !message.thinkingExpanded }
        : message
    )));
  }

  function toggleProgressFlow(messageId: string) {
    setMessages((current) => current.map((message) => (
      message.id === messageId
        ? { ...message, progressExpanded: !message.progressExpanded }
        : message
    )));
  }

  function toggleRoleProgress(messageId: string) {
    setMessages((current) => current.map((message) => (
      message.id === messageId
        ? { ...message, roleProgressExpanded: !message.roleProgressExpanded }
        : message
    )));
  }

  function toggleTopicRoles(messageId: string) {
    setMessages((current) => current.map((message) => (
      message.id === messageId
        ? {
            ...message,
            topicRolesExpanded: !(message.topicRolesExpanded ?? true),
            topicRoleCards: message.topicRolesExpanded !== false
              ? message.topicRoleCards?.map((card) => ({ ...card, topicRoleExpanded: false }))
              : message.topicRoleCards,
          }
        : message
    )));
  }

  function toggleTopicRoleCard(messageId: string, roleId: string, expanded: boolean) {
    const shouldRestoreRoleStart = expanded && Boolean(messages
      .find((message) => message.id === messageId)
      ?.topicRoleCards?.some((card) => card.roleId !== roleId && card.topicRoleExpanded === true));
    if (shouldRestoreRoleStart) {
      shouldFollowScrollRef.current = false;
      userRequestedScrollResumeRef.current = false;
    }
    setMessages((current) => current.map((message) => (
      message.id === messageId
        ? {
            ...message,
            topicRoleCards: message.topicRoleCards?.map((card) => ({
              ...card,
              topicRoleExpanded: card.roleId === roleId ? expanded : false,
            })),
          }
        : message
    )));
    if (!shouldRestoreRoleStart) return;

    const cardKey = `${messageId}:${roleId}`;
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const body = bodyRef.current;
        const card = topicRoleCardRefs.current.get(cardKey);
        if (!body || !card) return;
        const targetTop = body.scrollTop
          + card.getBoundingClientRect().top
          - body.getBoundingClientRect().top
          - 8;
        body.scrollTo({ top: Math.max(0, targetTop), behavior: 'auto' });
      });
    });
  }

  function toggleTopicRoleThinking(messageId: string, roleId: string) {
    setMessages((current) => current.map((message) => (
      message.id === messageId
        ? {
            ...message,
            topicRoleCards: message.topicRoleCards?.map((card) => card.roleId === roleId
        ? { ...card, thinkingExpanded: !(card.thinkingExpanded ?? false) }
              : card),
          }
        : message
    )));
  }

  function startRevealTimer(assistantId: string, streamRun: number, signal: AbortSignal) {
    if (streamTimerRef.current !== null) return;

    streamLastRevealAtRef.current = performance.now();
    streamTimerRef.current = window.setInterval(() => {
      if (signal.aborted || streamRunRef.current !== streamRun) {
        resetStreamAnimationState();
        return;
      }

      const now = performance.now();
      const elapsedMs = streamLastRevealAtRef.current === null
        ? STREAM_REVEAL_INTERVAL_MS
        : now - streamLastRevealAtRef.current;
      streamLastRevealAtRef.current = now;
      const thinkingRaw = thinkingRawContentRef.current;
      const thinkingBacklog = thinkingRaw.length - thinkingDisplayedLengthRef.current;
      if (thinkingBacklog > 0) {
        const thinkingPhaseComplete = streamRawContentRef.current.length > 0 || Boolean(streamDonePayloadRef.current);
        const revealRate = thinkingBacklog > 300
          ? STREAM_REVEAL_RATES.highBacklog
          : thinkingBacklog > 100
            ? STREAM_REVEAL_RATES.mediumBacklog
            : STREAM_REVEAL_RATES.normal;
        const effectiveRevealRate = thinkingPhaseComplete
          ? Math.max(revealRate, STREAM_REVEAL_RATES.completed)
          : revealRate;
        const revealAdvance = advanceStreamRevealCredit(
          thinkingRevealCreditRef.current,
          effectiveRevealRate,
          elapsedMs,
        );
        thinkingRevealCreditRef.current = revealAdvance.remainingCredit;
        if (revealAdvance.stepCount < 1) return;

        let nextThinkingLength = thinkingDisplayedLengthRef.current;
        for (let i = 0; i < revealAdvance.stepCount; i += 1) {
          const candidate = computeNextSafeMarkdownLength(
            thinkingRaw,
            nextThinkingLength,
            thinkingPhaseComplete,
          );
          if (candidate <= nextThinkingLength) break;
          nextThinkingLength = candidate;
          if (nextThinkingLength >= thinkingRaw.length) break;
        }

        if (nextThinkingLength > thinkingDisplayedLengthRef.current) {
          thinkingDisplayedLengthRef.current = nextThinkingLength;
          const thinkingContent = thinkingRaw.slice(0, nextThinkingLength);
          setMessages((current) => current.map((message) => {
            if (message.id !== assistantId) return message;
            const withThinking = {
              ...message,
              deepThink: true,
              thinkingExpanded: message.thinkingExpanded ?? true,
              thinkingStartedAt: message.thinkingStartedAt ?? Date.now(),
              thinkingContent,
              progressStatus: '思考中' as const,
            };
            return message.topicAnalysisMode === 'multi_role'
              ? replaceActiveProgressNodes(withThinking, [{ key: 'synthesis', label: '综合各视角并深度思考中' }])
              : appendProgressNodes(
                  replaceActiveProgressNodes(withThinking, [{ key: 'thinking', label: '思考中' }]),
                  [
                    { key: 'reading', label: '阅读笔记完成' },
                    ...(message.skillName ? [{ key: 'skill', label: `加载${message.skillName}技能完成` }] : []),
                  ],
                );
          }));
        }
        return;
      }
      thinkingRevealCreditRef.current = 0;

      const raw = streamRawContentRef.current;
      const backlog = raw.length - streamDisplayedLengthRef.current;
      if (backlog <= 0) {
        streamRevealCreditRef.current = 0;
        if (streamDonePayloadRef.current) finalizeStreamMessage(assistantId);
        return;
      }

      let nextLength = streamDisplayedLengthRef.current;
      const revealRate = backlog > 300
        ? STREAM_REVEAL_RATES.highBacklog
        : backlog > 100
          ? STREAM_REVEAL_RATES.mediumBacklog
          : STREAM_REVEAL_RATES.normal;
      const effectiveRevealRate = streamDonePayloadRef.current
        ? Math.max(revealRate, STREAM_REVEAL_RATES.completed)
        : revealRate;
      const revealAdvance = advanceStreamRevealCredit(
        streamRevealCreditRef.current,
        effectiveRevealRate,
        elapsedMs,
      );
      const stepCount = revealAdvance.stepCount;
      streamRevealCreditRef.current = revealAdvance.remainingCredit;
      if (stepCount < 1) return;

      for (let i = 0; i < stepCount; i += 1) {
        const candidate = computeNextSafeMarkdownLength(
          raw,
          nextLength,
          Boolean(streamDonePayloadRef.current),
        );
        if (candidate <= nextLength) break;
        nextLength = candidate;
        if (nextLength >= raw.length) break;
      }

      if (nextLength > streamDisplayedLengthRef.current) {
        streamDisplayedLengthRef.current = nextLength;
        const content = raw.slice(0, nextLength);
        setMessages((current) => current.map((message) => {
          if (message.id !== assistantId) return message;
          const thinkingDurationMs = message.thinkingStartedAt && !message.thinkingDurationMs
            ? Date.now() - message.thinkingStartedAt
            : message.thinkingDurationMs;
          if (message.topicAnalysisMode === 'multi_role') {
            const synthesisFinished = message.progressNodes?.some((node) => node.key === 'synthesis');
            const withContent = {
              ...message,
              content,
              thinkingDurationMs,
              progressStatus: '综合各视角生成回答中' as const,
            };
            return synthesisFinished
              ? withContent
              : replaceActiveProgressNodes(withContent, [{
                  key: 'synthesis',
                  label: '综合各视角生成回答中',
                }]);
          }
          return appendProgressNodes(
            replaceActiveProgressNodes(
              { ...message, content, thinkingDurationMs, progressStatus: message.skillName ? '利用投资技能生成回答中' : '生成回答中' },
              [{ key: 'answering', label: message.skillName ? `利用${message.skillName}技能生成回答中` : '生成回答中' }],
            ),
            [
              { key: 'reading', label: '阅读笔记完成' },
              ...(message.skillName ? [{ key: 'skill', label: `加载${message.skillName}技能完成` }] : []),
            ],
          );
        }));
      }

      if (streamDonePayloadRef.current && streamDisplayedLengthRef.current >= raw.length) {
        finalizeStreamMessage(assistantId);
      }
    }, STREAM_REVEAL_INTERVAL_MS);
  }

  function resetSheetState() {
    stopActiveAssistantStream();
    streamRunRef.current += 1;
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    resetStreamAnimationState();
    shouldFollowScrollRef.current = true;
    userRequestedScrollResumeRef.current = false;
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
    setInput('');
    setDeepThink(false);
    setSkillPanelOpen(false);
    setTopicParticipantPickerOpen(false);
    setResearchTopicPanelOpen(false);
    setSelectedSkills([]);
    setTopicRoleAutoRecommend(true);
    setSelectedTopicRoleIds([]);
    manualSelectAllPendingRef.current = false;
    setSessionId(undefined);
    setMessages([]);
    setSending(false);
    setSkillsError(null);
    setChatError(null);
    setLastQuestion(null);
    setScopeOpen(false);
    setRecallSheetMessageId(null);
    setRecallNotesExpanded(false);
    setRecallArchiveExpanded(false);
    setSelectedRecallNoteId(null);
    setSelectedRecallNote(null);
    setSelectedRecallChunks([]);
    setSelectedRecallLoading(false);
    setSelectedRecallError(null);
    setSelectedArchiveReference(null);
    setArchiveSession(null);
    setArchiveSessionLoading(false);
    setArchiveSessionError(null);
    setSavedNoteDialogId(null);
    setVoiceMode(false);
    setVoiceCancelHint(false);
    setVoiceError(null);
    voiceAsr.cleanup();
    setScopeSelection(DEFAULT_SCOPE_SELECTION);
    sessionStorage.removeItem(scopeStorageKey);
    if (!startNewSession && !topicId) {
      INVESTMENT_ASSISTANT_LEGACY_SCOPE_STORAGE_KEYS.forEach((key) => sessionStorage.removeItem(key));
      clearResumeSessionId();
      clearAssistantSnapshot();
    }
  }

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      streamRunRef.current += 1;
      streamAbortRef.current?.abort();
      streamStopperCleanupRef.current?.();
      streamStopperCleanupRef.current = null;
      resetStreamAnimationState();
    };
  }, []);

  useLayoutEffect(() => {
    if (!active || didInitializePanelRef.current) return;
    didInitializePanelRef.current = true;

    if (startNewSession) {
      setInput(initialInput);
      setDeepThink(false);
      setSelectedSkills([]);
      setTopicRoleAutoRecommend(true);
      setSelectedTopicRoleIds([]);
      setScopeSelection(DEFAULT_SCOPE_SELECTION);
      return;
    }

    if (initialSnapshot) {
      writeScopeSelection(scopeStorageKey, initialSnapshot.scopeSelection);
      return;
    }

    setInput(initialInput);
    const selection = readScopeSelection(scopeStorageKey);
    setScopeSelection({ ...selection, shouldOpen: false });
    if (selection.shouldOpen) {
      writeScopeSelection(scopeStorageKey, { ...selection, shouldOpen: false });
    }
  }, [active, initialInput, scopeStorageKey, initialSnapshot, startNewSession]);

  useEffect(() => {
    if (active && skills.length === 0 && !skillsLoading && !skillsError) {
      loadSkills();
    }
  }, [active]);

  useEffect(() => {
    if (
      !topicId
      || topicRoleAutoRecommend
      || !manualSelectAllPendingRef.current
      || skillsLoading
    ) return;
    setSelectedSkills(skills);
    setSelectedTopicRoleIds(TOPIC_SYSTEM_ROLE_OPTIONS.map((role) => role.id));
    manualSelectAllPendingRef.current = false;
  }, [topicId, topicRoleAutoRecommend, skills, skillsLoading]);

  useEffect(() => {
    if (!active || didInitializeSessionRef.current) return;
    didInitializeSessionRef.current = true;

    const createFreshSession = () => {
      (topicId
        ? createChatSession('投资专题对话', topicId)
        : createChatSession('投资助手对话'))
        .then((session) => {
          if (!mountedRef.current) return;
          setChatError(null);
          setSessionId(session.id);
          if (!startNewSession && !topicId) setResumeSessionId(session.id);
        })
        .catch((error) => {
          console.warn('createChatSession failed', error);
          if (mountedRef.current) {
            setChatError('新建会话失败，原会话已保留');
          }
        });
    };

    const resetStaleSession = () => {
      if (!topicId) {
        clearResumeSessionId();
        clearAssistantSnapshot();
      }
      setSessionId(undefined);
      setMessages([]);
      setLastQuestion(null);
      setChatError(null);
    };

    const sessionMatchesPanel = (data: ChatSessionMessagesResponse) => (
      (data.session.topicId ?? undefined) === topicId
    );

    const handleSessionContextMismatch = () => {
      resetStaleSession();
      createFreshSession();
    };

    const handleSessionLoadFailure = (error: unknown) => {
      console.warn('getChatMessages failed', error);
      if (isChatSessionNotFoundError(error)) {
        resetStaleSession();
        createFreshSession();
        return;
      }

      // A timeout, offline transition, or server error does not prove that the
      // session was deleted. Keep its id and any local snapshot so reopening
      // cannot silently fork the conversation into a new session.
      setChatError('历史消息加载失败，当前会话已保留');
    };

    if (initialSnapshot?.sessionId) {
      if (!topicId) setResumeSessionId(initialSnapshot.sessionId);
      getChatMessages(initialSnapshot.sessionId)
        .then((data) => {
          if (!mountedRef.current || sessionMatchesPanel(data)) return;
          handleSessionContextMismatch();
        })
        .catch((error) => {
          if (!mountedRef.current) return;
          handleSessionLoadFailure(error);
        });
      return;
    }

    if (resumeSessionId) {
      setSessionId(resumeSessionId);
      if (!topicId) setResumeSessionId(resumeSessionId);
      getChatMessages(resumeSessionId)
        .then((data) => {
          if (!mountedRef.current) return;
          if (!sessionMatchesPanel(data)) {
            handleSessionContextMismatch();
            return;
          }
          const history = data.items
            .map(toLocalMessage)
            .filter((item): item is LocalMessage => item !== null);
          setMessages(history);
        })
        .catch((error) => {
          if (!mountedRef.current) return;
          handleSessionLoadFailure(error);
        });
      return;
    }

    if (initialSnapshot) {
      createFreshSession();
      return;
    }

    if (!topicId) createFreshSession();
  }, [active, resumeSessionId, initialSnapshot, startNewSession, topicId]);

  useEffect(() => {
    if (sessionId && !startNewSession && !topicId) {
      setResumeSessionId(sessionId);
    }
  }, [sessionId, startNewSession, topicId]);

  useEffect(() => {
    onSnapshotChangeRef.current = onSnapshotChange;
  }, [onSnapshotChange]);

  useEffect(() => {
    if (inputRef.current) resizeComposerInput(inputRef.current);
  }, [input]);

  useLayoutEffect(() => {
    const inputElement = inputRef.current;
    if (!active || !inputElement) return;
    let touchFocusPending = false;

    const handleTouchStart = (event: TouchEvent) => {
      if (document.activeElement === inputElement) return;

      touchFocusPending = true;
      inputFocusViewportHeightRef.current = getMobileViewportHeight();
      beginMobileKeyboardViewportSession(inputFocusViewportHeightRef.current);
      event.preventDefault();
    };

    const handleTouchEnd = (event: TouchEvent) => {
      if (!touchFocusPending) return;
      touchFocusPending = false;
      event.preventDefault();
      focusWithoutViewportScroll(inputElement);
    };

    const handleTouchCancel = () => {
      touchFocusPending = false;
    };

    // React/Safari may treat delegated touch listeners as passive. Registering
    // directly keeps preventDefault effective. Focus only after the finger is
    // released so the keyboard cannot move the sheet midway through the tap
    // and retarget its click to a control on the page underneath.
    inputElement.addEventListener('touchstart', handleTouchStart, { passive: false });
    inputElement.addEventListener('touchend', handleTouchEnd, { passive: false });
    inputElement.addEventListener('touchcancel', handleTouchCancel);
    return () => {
      inputElement.removeEventListener('touchstart', handleTouchStart);
      inputElement.removeEventListener('touchend', handleTouchEnd);
      inputElement.removeEventListener('touchcancel', handleTouchCancel);
    };
  }, [active, voiceMode]);

  useEffect(() => {
    const question = initialInput.trim();
    if (
      !active
      || !autoSendInitialInput
      || !sessionId
      || !question
      || autoSentInitialInputRef.current
    ) return;

    autoSentInitialInputRef.current = true;
    void handleSend(question);
  }, [active, autoSendInitialInput, initialInput, sessionId]);

  function buildSnapshot(): InvestmentAssistantSnapshot {
    return {
      topicId,
      sessionId,
      messages,
      input,
      deepThink,
      selectedSkill: selectedSkills[0] ?? null,
      selectedSkills,
      topicRoleAutoRecommend,
      selectedTopicRoleIds,
      scopeSelection,
      lastQuestion,
      sending,
      scrollTop: bodyRef.current?.scrollTop ?? lastKnownScrollTopRef.current,
    };
  }

  useEffect(() => {
    if (!active || !externalSnapshot) return;
    setSessionId(externalSnapshot.sessionId);
    setMessages(externalSnapshot.messages);
    setInput(externalSnapshot.input);
    setDeepThink(externalSnapshot.deepThink);
    setSelectedSkills(
      externalSnapshot.selectedSkills
        ?? (externalSnapshot.selectedSkill ? [externalSnapshot.selectedSkill] : []),
    );
    setTopicRoleAutoRecommend(topicId ? true : (externalSnapshot.topicRoleAutoRecommend ?? true));
    setSelectedTopicRoleIds(externalSnapshot.selectedTopicRoleIds ?? []);
    manualSelectAllPendingRef.current = false;
    setScopeSelection(externalSnapshot.scopeSelection);
    setLastQuestion(externalSnapshot.lastQuestion);
    setSending(externalSnapshot.sending);
    lastKnownScrollTopRef.current = externalSnapshot.scrollTop;
  }, [active, externalSnapshot]);

  useEffect(() => {
    if (!onSnapshotChangeRef.current) return;
    onSnapshotChangeRef.current(buildSnapshot());
  }, [active, sessionId, messages, input, deepThink, selectedSkills, topicRoleAutoRecommend, selectedTopicRoleIds, scopeSelection, lastQuestion, sending]);

  const isAtBottom = (element: HTMLDivElement) => (
    element.scrollHeight - element.scrollTop - element.clientHeight <= SCROLL_BOTTOM_EPSILON_PX
  );

  const scrollToBottom = () => {
    const element = bodyRef.current;
    if (!element) return;

    // Keep the first pending frame instead of continually cancelling it while
    // stream events arrive. Otherwise a busy stream can postpone scrolling
    // until the answer has nearly finished rendering.
    if (scrollRafRef.current !== null) return;

    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (!shouldFollowScrollRef.current) {
        return;
      }
      element.scrollTo({ top: element.scrollHeight, behavior: 'auto' });
    });
  };

  const stopFollowingScroll = () => {
    shouldFollowScrollRef.current = false;
    userRequestedScrollResumeRef.current = false;
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
  };

  const resumeFollowingScrollIfAtBottom = (element: HTMLDivElement) => {
    if (!shouldFollowScrollRef.current && !userRequestedScrollResumeRef.current) return false;
    if (!isAtBottom(element)) return false;

    const wasFollowing = shouldFollowScrollRef.current;
    shouldFollowScrollRef.current = true;
    userRequestedScrollResumeRef.current = false;
    if (!wasFollowing) scrollToBottom();
    return true;
  };

  useEffect(() => {
    const element = bodyRef.current;
    if (!element) return;

    const handleScroll = () => {
      lastKnownScrollTopRef.current = element.scrollTop;
      onSnapshotChangeRef.current?.(buildSnapshot());
      // Only an actual return to the bottom resumes following. Being merely
      // close to the bottom must not let streamed content pull the view down.
      resumeFollowingScrollIfAtBottom(element);
    };

    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        stopFollowingScroll();
      } else if (event.deltaY > 0 && !shouldFollowScrollRef.current) {
        userRequestedScrollResumeRef.current = true;
        resumeFollowingScrollIfAtBottom(element);
      }
    };

    const handleTouchStart = (event: TouchEvent) => {
      lastTouchYRef.current = event.touches[0]?.clientY ?? null;
      touchStartedWhileFollowingRef.current = shouldFollowScrollRef.current;
      touchMovedRef.current = false;

      // Suspend following as soon as the finger touches the scroller. Waiting
      // for scrollTop to change lets a streaming frame fight the first drag.
      if (shouldFollowScrollRef.current) stopFollowingScroll();
    };

    const handleTouchMove = (event: TouchEvent) => {
      const nextTouchY = event.touches[0]?.clientY;
      if (typeof nextTouchY !== 'number') return;
      if (lastTouchYRef.current !== null && nextTouchY > lastTouchYRef.current + 1) {
        touchMovedRef.current = true;
        stopFollowingScroll();
      } else if (
        lastTouchYRef.current !== null
        && nextTouchY < lastTouchYRef.current - 1
        && !shouldFollowScrollRef.current
      ) {
        touchMovedRef.current = true;
        userRequestedScrollResumeRef.current = true;
        resumeFollowingScrollIfAtBottom(element);
      }
      lastTouchYRef.current = nextTouchY;
    };

    const handleTouchEnd = () => {
      const wasTapWhileFollowing = touchStartedWhileFollowingRef.current && !touchMovedRef.current;
      lastTouchYRef.current = null;
      touchStartedWhileFollowingRef.current = false;
      touchMovedRef.current = false;

      if (wasTapWhileFollowing) {
        shouldFollowScrollRef.current = true;
        userRequestedScrollResumeRef.current = false;
        scrollToBottom();
        return;
      }

      resumeFollowingScrollIfAtBottom(element);
    };

    element.addEventListener('scroll', handleScroll, { passive: true });
    element.addEventListener('wheel', handleWheel, { passive: true });
    element.addEventListener('touchstart', handleTouchStart, { passive: true });
    element.addEventListener('touchmove', handleTouchMove, { passive: true });
    element.addEventListener('touchend', handleTouchEnd, { passive: true });
    element.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      element.removeEventListener('scroll', handleScroll);
      element.removeEventListener('wheel', handleWheel);
      element.removeEventListener('touchstart', handleTouchStart);
      element.removeEventListener('touchmove', handleTouchMove);
      element.removeEventListener('touchend', handleTouchEnd);
      element.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [active]);

  useLayoutEffect(() => {
    if (!active) return;
    const element = bodyRef.current;
    if (!element) return;

    const currentlyStreaming = sending || messages.some((message) => message.streaming);
    if (!currentlyStreaming || shouldFollowScrollRef.current) {
      shouldFollowScrollRef.current = true;
      userRequestedScrollResumeRef.current = false;
      scrollToBottom();
      return;
    }

    const scrollTop = externalSnapshot?.scrollTop ?? lastKnownScrollTopRef.current;
    if (scrollTop !== undefined) element.scrollTop = scrollTop;
  }, [active]);

  useLayoutEffect(() => {
    const element = bodyRef.current;
    if (!didRestoreSnapshotScrollRef.current && element && initialSnapshot?.scrollTop !== undefined) {
      element.scrollTop = initialSnapshot.scrollTop;
      shouldFollowScrollRef.current = isAtBottom(element);
      userRequestedScrollResumeRef.current = false;
      didRestoreSnapshotScrollRef.current = true;
      return;
    }
    if (!shouldFollowScrollRef.current) return;
    scrollToBottom();
  }, [messages, sending]);

  useEffect(() => {
    if (!active) return;

    messages.forEach((message) => {
      const token = message.memoryChangesRevealToken;
      if (!message.memoryChangesRevealPending || token === undefined) return;
      if (memoryChangesRevealRafRef.current.has(token)) return;

      const frames: { first: number; second?: number } = { first: 0 };
      frames.first = window.requestAnimationFrame(() => {
        frames.second = window.requestAnimationFrame(() => {
          memoryChangesRevealRafRef.current.delete(token);
          setMessages((current) => current.map((item) => (
            item.memoryChangesRevealToken === token
              ? { ...item, memoryChangesRevealPending: false }
              : item
          )));
        });
      });
      memoryChangesRevealRafRef.current.set(token, frames);
    });
  }, [active, messages]);

  useLayoutEffect(() => {
    if (!active || !focusMessageId || focusedMessageIdRef.current === focusMessageId) return;
    const target = Array.from(
      bodyRef.current?.querySelectorAll<HTMLElement>('[data-message-id]') ?? [],
    ).find((element) => element.dataset.messageId === focusMessageId);
    if (!target) return;
    focusedMessageIdRef.current = focusMessageId;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [active, focusMessageId, messages]);

  useEffect(() => () => {
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
    memoryChangesRevealRafRef.current.forEach(({ first, second }) => {
      window.cancelAnimationFrame(first);
      if (second !== undefined) window.cancelAnimationFrame(second);
    });
    memoryChangesRevealRafRef.current.clear();
  }, []);

  const loadSkills = async () => {
    setSkillsLoading(true);
    setSkillsError(null);
    try {
      const response = await fetchSkills();
      setSkills(response.items);
    } catch (error) {
      setSkillsError(error instanceof Error ? error.message : '加载失败');
    } finally {
      setSkillsLoading(false);
    }
  };

  const loadResearchTopics = async () => {
    setResearchTopicsLoading(true);
    setResearchTopicsError(null);
    try {
      const response = await listResearchTopics();
      setResearchTopics(response.items);
    } catch (error) {
      setResearchTopicsError(error instanceof Error ? error.message : '专题加载失败');
    } finally {
      setResearchTopicsLoading(false);
    }
  };

  useEffect(() => {
    if (!selectedRecallNote || selectedRecallChunks.length === 0) return;

    const timer = window.setTimeout(() => {
      const target = document.querySelector<HTMLElement>('.investment-assistant-recall-detail .chunk-highlight');
      scrollElementInsideContainer(recallBodyRef.current, target);
    }, 100);

    return () => window.clearTimeout(timer);
  }, [selectedRecallNote, selectedRecallChunks]);

  useEffect(() => {
    if (!selectedArchiveReference || !archiveSession) return;

    const timer = window.setTimeout(() => {
      const target = document.querySelector<HTMLElement>('.investment-assistant-archive-reference-message.is-highlighted');
      scrollElementInsideContainer(archiveReferenceBodyRef.current, target);
    }, 100);

    return () => window.clearTimeout(timer);
  }, [selectedArchiveReference, archiveSession]);

  if (!active) return null;

  const handleSuggestionClick = (text: string) => {
    void handleSend(text);
  };

  const openVoiceInput = () => {
    setSkillPanelOpen(false);
    setResearchTopicPanelOpen(false);
    setVoiceError(null);
    setVoiceMode(true);
    inputRef.current?.blur();
  };

  const closeVoiceInput = () => {
    voiceAsr.cleanup();
    voicePressStartYRef.current = null;
    setVoiceMode(false);
    setVoiceCancelHint(false);
    window.requestAnimationFrame(() => {
      inputFocusViewportHeightRef.current = getMobileViewportHeight();
      beginMobileKeyboardViewportSession(inputFocusViewportHeightRef.current);
      focusWithoutViewportScroll(inputRef.current);
    });
  };

  const handleVoicePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (voiceAsr.status !== 'idle') return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    voicePressStartYRef.current = event.clientY;
    setVoiceCancelHint(false);
    setVoiceError(null);
    void voiceAsr.start();
  };

  const handleVoicePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (voicePressStartYRef.current === null) return;
    setVoiceCancelHint(voicePressStartYRef.current - event.clientY >= 60);
  };

  const finishVoiceInput = (event: React.PointerEvent<HTMLButtonElement>, forceCancel = false) => {
    if (voicePressStartYRef.current === null) return;
    event.preventDefault();
    voicePressStartYRef.current = null;
    const shouldCancel = forceCancel || voiceCancelHint;
    setVoiceCancelHint(false);
    void voiceAsr.finish(shouldCancel);
  };

  const handleSkillSelect = (skill: Skill) => {
    if (!topicId) {
      setSelectedSkills([skill]);
      setSkillPanelOpen(false);
      return;
    }
    setSelectedSkills((current) => (
      current.some((item) => item.id === skill.id)
        ? current.filter((item) => item.id !== skill.id)
        : [...current, skill]
    ));
    manualSelectAllPendingRef.current = false;
    setChatError(null);
  };

  const handleTopicRoleSelect = (roleId: string) => {
    setSelectedTopicRoleIds((current) => (
      current.includes(roleId)
        ? current.filter((item) => item !== roleId)
        : [...current, roleId]
    ));
    manualSelectAllPendingRef.current = false;
    setChatError(null);
  };

  const handleTopicAutoRecommendChange = (enabled: boolean) => {
    setTopicRoleAutoRecommend(enabled);
    if (!enabled) {
      manualSelectAllPendingRef.current = true;
      setSelectedSkills(skills);
      setSelectedTopicRoleIds(TOPIC_SYSTEM_ROLE_OPTIONS.map((role) => role.id));
    }
    setChatError(null);
  };

  const handleTopicToggleAll = () => {
    manualSelectAllPendingRef.current = false;
    const allSkillsSelected = skills.every((skill) => selectedSkills.some((item) => item.id === skill.id));
    const allRolesSelected = TOPIC_SYSTEM_ROLE_OPTIONS.every((role) => selectedTopicRoleIds.includes(role.id));
    if (allSkillsSelected && allRolesSelected) {
      setSelectedSkills([]);
      setSelectedTopicRoleIds([]);
    } else {
      setSelectedSkills(skills);
      setSelectedTopicRoleIds(TOPIC_SYSTEM_ROLE_OPTIONS.map((role) => role.id));
    }
    setChatError(null);
  };

  const handleSkillClear = () => {
    setSelectedSkills([]);
    setSkillPanelOpen(false);
  };

  const handleResearchTopicPanelToggle = () => {
    const nextOpen = !researchTopicPanelOpen;
    setResearchTopicPanelOpen(nextOpen);
    setSkillPanelOpen(false);
    if (nextOpen) void loadResearchTopics();
  };

  const handleResearchTopicSelect = (topic: ResearchTopic) => {
    setResearchTopicPanelOpen(false);
    if (topic.id === topicId) return;
    stopActiveAssistantStream();
    onOpenTopic?.(topic.id, buildSnapshot(), topic);
  };

  const updateScopeSelection = (next: ScopeSelection) => {
    setScopeSelection(next);
    writeScopeSelection(scopeStorageKey, next);
  };

  const handleRemoveNote = (noteId: string) => {
    const nextNotes = selectedNotes.filter((note) => note.id !== noteId);
    updateScopeSelection({
      ...scopeSelection,
      noteIds: nextNotes.map((note) => note.id),
      noteTitles: nextNotes.map((note) => note.title),
      mode: nextNotes.length > 0 ? 'notes' : scopeSelection.mode,
      shouldOpen: false,
    });
  };

  const handleClearNotes = () => {
    updateScopeSelection({
      ...scopeSelection,
      ...EMPTY_NOTES_SCOPE,
      shouldOpen: false,
    });
  };

  const handleClearFilters = () => {
    updateScopeSelection({
      ...scopeSelection,
      ...EMPTY_FILTER_SCOPE,
      ...(topicId ? { tags: [...topicTags] } : {}),
      shouldOpen: false,
    });
  };

  const handleRemoveFilter = (dimension: ScopeFilterDimension) => {
    if (dimension === 'title') {
      updateScopeSelection({
        ...scopeSelection,
        title: undefined,
        shouldOpen: false,
      });
      return;
    }

    if (dimension === 'tags') {
      updateScopeSelection({
        ...scopeSelection,
        tags: topicId ? [...topicTags] : [],
        shouldOpen: false,
      });
      return;
    }

    updateScopeSelection({
      ...scopeSelection,
      datePreset: 'any',
      updatedAtStart: undefined,
      updatedAtEnd: undefined,
      shouldOpen: false,
    });
  };

  const resetRecallDetail = () => {
    recallRequestRef.current += 1;
    setSelectedRecallNoteId(null);
    setSelectedRecallNote(null);
    setSelectedRecallChunks([]);
    setSelectedRecallLoading(false);
    setSelectedRecallError(null);
  };

  const openRecallSheet = (message: LocalMessage) => {
    if (!message.citations?.length && !message.chatArchiveReferences?.length) return;
    setCitationGroup([]);
    setRecallSheetMessageId(message.id);
    setRecallNotesExpanded(false);
    setRecallArchiveExpanded(false);
    resetRecallDetail();
  };

  const openRecallNoteFromAnswer = (citation: ChatCitation, chunk?: ChatCitationChunk) => {
    setRecallSheetMessageId(null);
    setCitationGroup([]);
    const firstReferencedChunk = chunk ?? citation.chunks[0];
    void openRecallNote(citation.noteId, firstReferencedChunk ? [firstReferencedChunk] : []);
  };

  const openCitationGroupFromAnswer = (citations: ChatCitation[]) => {
    if (citations.length === 0) return;
    setRecallSheetMessageId(null);
    setCitationGroup(citations);
    resetRecallDetail();
  };


  const closeRecallSheet = () => {
    setCitationGroup([]);
    setRecallSheetMessageId(null);
    setRecallNotesExpanded(false);
    setRecallArchiveExpanded(false);
    resetRecallDetail();
  };

  const closeCitationReference = () => {
    setCitationGroup([]);
    resetRecallDetail();
  };

  const returnToCitationGroup = () => {
    resetRecallDetail();
  };

  const openRecallNote = async (noteId: string, chunks: ChatCitationChunk[] = []) => {
    const requestId = recallRequestRef.current + 1;
    recallRequestRef.current = requestId;
    setSelectedRecallNoteId(noteId);
    setSelectedRecallChunks(chunks);
    setSelectedRecallNote(null);
    setSelectedRecallError(null);
    setSelectedRecallLoading(true);
    try {
      const note = await fetchNote(noteId);
      if (recallRequestRef.current === requestId) {
        setSelectedRecallNote(note);
      }
    } catch (error) {
      if (recallRequestRef.current === requestId) {
        setSelectedRecallError(error instanceof Error ? error.message : '笔记加载失败，请稍后重试');
      }
    } finally {
      if (recallRequestRef.current === requestId) {
        setSelectedRecallLoading(false);
      }
    }
  };

  const resetArchiveReference = () => {
    archiveRequestRef.current += 1;
    setSelectedArchiveReference(null);
    setArchiveSession(null);
    setArchiveSessionLoading(false);
    setArchiveSessionError(null);
  };

  const closeArchiveReference = () => {
    resetArchiveReference();
    setArchiveReferenceGroup([]);
    setRecallSheetMessageId(null);
    setRecallNotesExpanded(false);
    setRecallArchiveExpanded(false);
    resetRecallDetail();
  };

  const returnToRecallSheet = () => {
    resetArchiveReference();
  };

  const openArchiveReference = async (reference: ChatArchiveReference) => {
    const requestId = archiveRequestRef.current + 1;
    archiveRequestRef.current = requestId;
    setSelectedArchiveReference(reference);
    setArchiveSession(null);
    setArchiveSessionError(null);
    setArchiveSessionLoading(true);
    try {
      const response = await getChatMessages(reference.sessionId, 10_000);
      if (archiveRequestRef.current === requestId) {
        setArchiveSession(response);
      }
    } catch (error) {
      if (archiveRequestRef.current === requestId) {
        setArchiveSessionError(error instanceof Error ? error.message : '历史会话加载失败，请稍后重试');
      }
    } finally {
      if (archiveRequestRef.current === requestId) {
        setArchiveSessionLoading(false);
      }
    }
  };

  const openArchiveReferenceFromSheet = (reference: ChatArchiveReference) => {
    setArchiveReferenceGroup([]);
    void openArchiveReference(reference);
  };

  const openArchiveReferenceFromAnswer = (reference: ChatArchiveReference) => {
    setRecallSheetMessageId(null);
    setArchiveReferenceGroup([]);
    resetRecallDetail();
    void openArchiveReference(reference);
  };

  const openArchiveReferenceGroupFromAnswer = (references: ChatArchiveReference[]) => {
    if (references.length === 0) return;
    resetArchiveReference();
    setRecallSheetMessageId(null);
    setArchiveReferenceGroup(composeArchiveReferencesBySession(references));
    resetRecallDetail();
  };

  const buildScopePayload = () => {
    if (selectedNotes.length > 0) {
      return {
        noteIds: selectedNotes.map((note) => note.id),
      };
    }
    const presetRange = computeBeijingPresetRange(scopeSelection.datePreset);
    const title = scopeSelection.title?.trim() || undefined;
    const hasExplicitTopicTags = Boolean(topicId && scopeSelection.mode === 'filter');
    const tags = scopeSelection.tags.length > 0
      ? scopeSelection.tags
      : hasExplicitTopicTags
        ? []
        : undefined;
    const sourceTypes = isDefaultSourceTypes(scopeSelection.sourceTypes)
      ? undefined
      : scopeSelection.sourceTypes;
    if (!title && !tags?.length && !hasExplicitTopicTags && !presetRange && !sourceTypes?.length) {
      return undefined;
    }
    return {
      title,
      tags,
      updatedAtStart: presetRange?.start,
      updatedAtEnd: presetRange?.end,
      sourceTypes,
    };
  };

  async function handleSend(question = input.trim()) {
    const trimmed = question.trim();
    if (!trimmed || isStreaming) return;
    if (
      topicId
      && !topicRoleAutoRecommend
      && selectedSkills.length === 0
      && selectedTopicRoleIds.length === 0
    ) {
      setChatError('手动推荐模式请至少选择一个投资技能或系统角色');
      setTopicParticipantPickerOpen(true);
      return;
    }

    // The send action is already committed at this point, so it is safe to
    // dismiss the iOS keyboard without risking the tap being retargeted to the
    // overlay before the button's click handler runs.
    inputRef.current?.blur();
    const activeSkills = topicId && topicRoleAutoRecommend ? [] : selectedSkills;
    const activeSkill = activeSkills[0];
    const activeSkillName = activeSkills.map((skill) => skill.name).join('、') || undefined;
    const userId = `user-${Date.now()}`;
    const assistantId = `assistant-${Date.now()}`;
    shouldFollowScrollRef.current = bodyRef.current ? isAtBottom(bodyRef.current) : true;
    userRequestedScrollResumeRef.current = false;
    setInput('');
    setSending(true);
    setChatError(null);
    setLastQuestion(trimmed);
    setMessages((current) => [
      ...current,
      { id: userId, role: 'user', content: trimmed },
      {
        id: assistantId,
        role: 'assistant',
        content: '',
        streaming: true,
        progressStatus: selectedNotes.length > 0 ? '阅读笔记中' : '理解问题中',
        skillName: topicId ? undefined : activeSkillName,
        deepThink,
        thinkingExpanded: deepThink,
        thinkingStartedAt: undefined,
        progressExpanded: true,
        roleProgressExpanded: false,
      },
    ]);

    streamAbortRef.current?.abort();
    resetStreamAnimationState();
    const controller = new AbortController();
    const streamRun = streamRunRef.current + 1;
    streamRunRef.current = streamRun;
    streamAbortRef.current = controller;
    const unregisterStreamStopper = registerAssistantStreamStopper(() => {
      if (streamAbortRef.current !== controller || streamRunRef.current !== streamRun) return;
      unregisterStreamStopper();
      if (streamStopperCleanupRef.current === unregisterStreamStopper) {
        streamStopperCleanupRef.current = null;
      }
      streamRunRef.current += 1;
      controller.abort();
      streamAbortRef.current = null;
      flushBufferedStreamUi(new Set(topicRoleRetryingRef.current));
      flushThinkingStreamUi(assistantId);
      resetStreamAnimationState();
      setSending(false);
      setMessages((current) => current.flatMap((message) => {
        if (message.id !== assistantId) return [message];
        return message.content || message.thinkingContent || message.topicRoleCards?.some((card) => card.content)
          ? [{ ...message, streaming: false }]
          : [];
      }));
    });
    streamStopperCleanupRef.current = unregisterStreamStopper;

    try {
      await streamChatMessage(
        {
          sessionId,
          topicId,
          question: trimmed,
          skillId: topicId ? undefined : activeSkill?.id,
          skillIds: topicId && activeSkills.length > 0 ? activeSkills.map((skill) => skill.id) : undefined,
          topicRoleSelectionMode: topicId ? (topicRoleAutoRecommend ? 'auto' : 'manual') : undefined,
          roleIds: topicId && !topicRoleAutoRecommend ? selectedTopicRoleIds : undefined,
          deepThink,
          noteIds: selectedNotes.length > 0 ? selectedNotes.map((note) => note.id) : undefined,
          scope: buildScopePayload(),
        },
        (event) => {
          if (controller.signal.aborted || streamRunRef.current !== streamRun) return;

          if (event.event === 'session') {
            setSessionId(event.data.session.id);
          }
          if (event.event === 'delta') {
            const contentType = event.data.contentType ?? 'text';
            if (contentType === 'thinking') {
              queueThinkingDelta(assistantId, event.data.delta, streamRun, controller.signal);
              return;
            }

            flushBufferedStreamUi();
            streamRawContentRef.current += event.data.delta;
            setMessages((current) => current.map((message) => {
              if (message.id !== assistantId) return message;
              const thinkingRevealPending = thinkingDisplayedLengthRef.current < thinkingRawContentRef.current.length;
              if (thinkingRevealPending) return message;
              const thinkingDurationMs = !thinkingRevealPending && message.thinkingStartedAt && !message.thinkingDurationMs
                ? Date.now() - message.thinkingStartedAt
                : message.thinkingDurationMs;
              if (message.topicAnalysisMode === 'multi_role') {
                return replaceActiveProgressNodes({
                  ...message,
                  progressStatus: '综合各视角生成回答中',
                  thinkingDurationMs,
                }, [{
                  key: 'synthesis',
                  label: '综合各视角生成回答中',
                }]);
              }
              return appendProgressNodes(
                replaceActiveProgressNodes(
                  { ...message, progressStatus: getAnsweringStatus(topicId ? undefined : activeSkill?.name), thinkingDurationMs },
                  [{
                    key: 'answering',
                    label: !topicId && activeSkill ? `利用${activeSkill.name}技能生成回答中` : '生成回答中',
                  }],
                ),
                [
                  { key: 'reading', label: '阅读笔记完成' },
                  ...(!topicId && activeSkill ? [{ key: 'skill', label: `加载${activeSkill.name}技能完成` }] : []),
                  ...(hasThinkingOutput(message) ? [{ key: 'thinking', label: '思考完成' }] : []),
                ],
              );
            }));
            startRevealTimer(assistantId, streamRun, controller.signal);
          }
          if (event.event === 'role_plan') {
            const financialSkills = event.data.selectedFinancialSkills
              ?? (event.data.selectedFinancialSkill ? [event.data.selectedFinancialSkill] : []);
            const definitions: Array<TopicRoleDefinition | TopicFinancialSkillDefinition> = [
              ...event.data.selectedRoles,
              ...financialSkills,
            ];
            setMessages((current) => current.map((message) => {
              if (message.id !== assistantId) return message;
              const topicRoleCards: TopicRoleCard[] = definitions.map((definition) => ({
                roleId: definition.roleId,
                displayName: definition.displayName,
                description: definition.description,
                status: 'waiting',
                phase: deepThink ? 'thinking' : 'answering',
                content: '',
                thinkingContent: '',
                thinkingExpanded: false,
                topicRoleExpanded: false,
                thinkingTokens: 0,
                outputTokens: 0,
              }));
              const plannedMessage = appendProgressNode(
                removeActiveProgressNode({
                  ...message,
                  topicAnalysisMode: event.data.mode,
                  topicRoleCards,
                  topicRolesExpanded: true,
                  roleProgressExpanded: false,
                  progressStatus: event.data.mode === 'multi_role' ? '多角色分析中' : '生成回答中',
                }, 'answerMode'),
                {
                  key: 'answerMode',
                  label: formatAnswerModeLabel({
                    topicAnalysisMode: event.data.mode,
                    topicRoleCards,
                  }),
                },
              );
              return replaceActiveProgressNodes(plannedMessage, event.data.mode === 'multi_role'
                ? [{ key: 'roles', label: formatRoleProgressLabel(topicRoleCards) }]
                : [{ key: 'answering', label: '生成回答中' }]);
            }));
          }
          if (event.event === 'role_start' || event.event === 'role_reset' || event.event === 'role_done' || event.event === 'role_error' || event.event === 'role_thinking_delta' || event.event === 'role_delta') {
            const roleKey = topicRoleBufferKey(assistantId, event.data.roleId);
            if (event.event === 'role_thinking_delta' || event.event === 'role_delta') {
              queueTopicRoleDelta(
                assistantId,
                event.data.roleId,
                event.data.content,
                event.event === 'role_thinking_delta' ? 'thinking' : 'answering',
              );
              return;
            }
            if (event.event === 'role_reset') {
              flushBufferedStreamUi(new Set([roleKey]));
              topicRoleRetryingRef.current.add(roleKey);
              topicRoleDeltaBufferRef.current.delete(roleKey);
            }
            if (event.event === 'role_done' || event.event === 'role_error') {
              flushBufferedStreamUi(new Set([roleKey]));
              topicRoleRetryingRef.current.delete(roleKey);
            }
            setMessages((current) => current.map((message) => {
              if (message.id !== assistantId) return message;
              const topicRoleCards = message.topicRoleCards?.map((card) => {
                if (card.roleId !== event.data.roleId) return card;
                if (event.event === 'role_start') {
                  return {
                    ...card,
                    status: 'running' as const,
                    phase: deepThink ? 'thinking' as const : 'answering' as const,
                    thinkingExpanded: false,
                    topicRoleExpanded: false,
                    thinkingTokens: 0,
                    outputTokens: card.outputTokens ?? 0,
                  };
                }
                if (event.event === 'role_reset') {
                  return {
                    ...card,
                    status: 'running' as const,
                    phase: deepThink ? 'thinking' as const : 'answering' as const,
                    thinkingContent: '',
                    thinkingExpanded: false,
                    topicRoleExpanded: false,
                    thinkingTokens: 0,
                    outputTokens: 0,
                    error: undefined,
                  };
                }
                if (event.event === 'role_done') {
                  return {
                    ...card,
                    status: 'done' as const,
                    // The final card reports answer tokens only; thinking
                    // tokens are intentionally excluded from this number.
                    outputTokens: estimateOutputTokenCount(card.content),
                  };
                }
                if (event.event === 'role_error') return { ...card, status: 'error' as const, error: event.data.error };
                return card;
              });
              return upsertActiveProgressNode({
                ...message,
                progressStatus: '多角色分析中',
                topicRoleCards,
              }, { key: 'roles', label: formatRoleProgressLabel(topicRoleCards) });
            }));
          }
          if (event.event === 'synthesis_start') {
            flushBufferedStreamUi();
            setMessages((current) => current.map((message) => {
              if (message.id !== assistantId) return message;
              const withCompletedRoles = appendProgressNode(
                replaceActiveProgressNodes({
                  ...message,
                  progressStatus: '综合各视角生成回答中',
                  topicRoleDurationMs: event.data.roleDurationMs,
                }, []),
                { key: 'roles', label: formatRoleProgressLabel(message.topicRoleCards, true) },
              );
              return replaceActiveProgressNodes(withCompletedRoles, [{
                key: 'synthesis',
                label: '综合各视角生成回答中',
              }]);
            }));
          }
          if (event.event === 'synthesis_delta') {
            streamRawContentRef.current += event.data.content;
            if (!synthesisContentStartedRef.current.has(assistantId)) {
              synthesisContentStartedRef.current.add(assistantId);
              flushBufferedStreamUi();
              setMessages((current) => current.map((message) => {
                if (message.id !== assistantId) return message;
                if (thinkingDisplayedLengthRef.current < thinkingRawContentRef.current.length) return message;
                return {
                  ...message,
                  progressStatus: '综合各视角生成回答中',
                };
              }));
            }
            startRevealTimer(assistantId, streamRun, controller.signal);
          }
          if (event.event === 'synthesis_done') {
            flushBufferedStreamUi();
            const revealPending = thinkingDisplayedLengthRef.current < thinkingRawContentRef.current.length
              || streamDisplayedLengthRef.current < streamRawContentRef.current.length;
            if (!revealPending) {
              setMessages((current) => current.map((message) => message.id === assistantId
                ? appendProgressNode(
                    replaceActiveProgressNodes(message, []),
                    { key: 'synthesis', label: '已综合各视角并生成回答' },
                  )
                : message));
            }
          }
          if (event.event === 'progress') {
            setMessages((current) => current.map((message) => {
              if (message.id !== assistantId) return message;
              if (event.data.stage === 'planning') {
                return replaceActiveProgressNodes(
                  { ...message, progressStatus: '理解问题中' },
                  [{ key: 'planning', label: '理解问题中' }],
                );
              }
              if (event.data.stage === 'searching') {
                const nextMessage = appendProgressNode(
                  removeActiveProgressNode({ ...message, progressStatus: '查找笔记中' }, 'planning'),
                  { key: 'planning', label: '理解问题完成' },
                );
                return upsertActiveProgressNode(nextMessage, { key: 'retrieval', label: '查找笔记中' });
              }
              if (event.data.stage === 'chat_archive_searching') {
                const nextMessage = appendProgressNode(
                  removeActiveProgressNode(
                    {
                      ...message,
                      chatArchiveTriggered: true,
                      progressStatus: getMessageActiveProgressNodes(message).some((node) => node.key === 'retrieval')
                        ? '查找笔记中'
                        : '查找历史对话中',
                    },
                    'planning',
                  ),
                  { key: 'planning', label: '理解问题完成' },
                );
                return upsertActiveProgressNode(nextMessage, { key: 'chatArchive', label: '查找历史对话中' });
              }
              if (event.data.stage === 'chat_archive_done') {
                const topicCount = event.data.chatArchiveTopicCount ?? 0;
                const withoutArchive = removeActiveProgressNode({
                  ...message,
                  chatArchiveTriggered: true,
                  chatArchiveTopicCount: topicCount,
                  chatArchiveReferences: event.data.chatArchiveReferences ?? [],
                }, 'chatArchive');
                const remainingActiveNodes = getMessageActiveProgressNodes(withoutArchive);
                const nextStatus = remainingActiveNodes.some((node) => node.key === 'reading')
                  ? '阅读笔记中'
                  : remainingActiveNodes.some((node) => node.key === 'retrieval')
                    ? '查找笔记中'
                    : message.progressStatus;
                const nextMessage = { ...withoutArchive, progressStatus: nextStatus };
                return topicCount > 0
                  ? appendProgressNode(nextMessage, {
                      key: 'chatArchive',
                      label: formatChatArchiveLabel({ chatArchiveTopicCount: topicCount }),
                    })
                  : nextMessage;
              }
              const nextMessage = removeActiveProgressNode({ ...message, progressStatus: '阅读笔记中' }, 'retrieval');
              return upsertActiveProgressNode(nextMessage, { key: 'reading', label: '阅读笔记中' });
            }));
          }
          if (event.event === 'retrieval') {
            setMessages((current) => current.map((message) => {
              if (message.id !== assistantId) return message;
              const withRetrieval = appendProgressNode(
                removeActiveProgressNode({
                      ...message,
                      recallCount: event.data.contextNoteCount ?? event.data.citations.length,
                      contextNoteCount: event.data.contextNoteCount,
                      citations: event.data.citations,
                    }, 'retrieval'),
                {
                  key: 'retrieval',
                  label: formatRetrievalLabel({
                    recallCount: event.data.contextNoteCount ?? event.data.citations.length,
                    contextNoteCount: event.data.contextNoteCount,
                    citations: event.data.citations,
                  }),
                  action: 'openRecall',
                },
              );
              if (!topicId) return withRetrieval;
              const readyToPlan = appendProgressNode(
                removeActiveProgressNode({ ...withRetrieval, progressStatus: '选择回答方式中' }, 'reading'),
                { key: 'reading', label: '阅读笔记完成' },
              );
              return upsertActiveProgressNode(readyToPlan, {
                key: 'answerMode',
                label: '正在选择回答方式',
              });
            }));
          }
          if (event.event === 'citations') {
            setMessages((current) => current.map((message) => (
              message.id === assistantId
                ? { ...message, citations: event.data.citations }
                : message
            )));
          }
          if (event.event === 'topic_suggestions') {
            setMessages((current) => current.map((message) => (
              message.id === assistantId
                ? { ...message, topicSuggestions: event.data.topics }
                : message
            )));
          }
          if (event.event === 'memory') {
            const revealToken = event.data.changes.length > 0
              ? memoryChangesRevealSequenceRef.current + 1
              : undefined;
            if (revealToken !== undefined) memoryChangesRevealSequenceRef.current = revealToken;
            setMessages((current) => current.map((message) => (
              message.id === assistantId
                ? {
                    ...message,
                    memoryChanges: event.data.changes,
                    memoryChangesRevealPending: revealToken !== undefined,
                    memoryChangesRevealToken: revealToken,
                  }
                : message
            )));
          }
          if (event.event === 'done') {
            if (!event.data.message) return;
            flushBufferedStreamUi();
            streamDonePayloadRef.current = {
              message: event.data.message,
              durationMs: event.data.durationMs,
            };
            if (event.data.message.content) {
              streamRawContentRef.current = event.data.message.content;
            }
            setMessages((current) => current.map((message) => {
              if (message.id !== assistantId) return message;
              const metadataMemoryChanges = getMetadataMemoryChanges(event.data.message.metadata);
              const shouldRevealMetadataChanges = Boolean(
                metadataMemoryChanges?.length && !message.memoryChanges?.length,
              );
              const revealToken = shouldRevealMetadataChanges
                ? memoryChangesRevealSequenceRef.current + 1
                : undefined;
              if (revealToken !== undefined) memoryChangesRevealSequenceRef.current = revealToken;
              return {
                ...message,
                citations: getMetadataCitations(event.data.message.metadata) ?? message.citations,
                chatArchiveReferences: getMetadataChatArchiveReferences(event.data.message.metadata) ?? message.chatArchiveReferences,
                topicSuggestions: getMetadataTopicSuggestions(event.data.message.metadata) ?? message.topicSuggestions,
                memoryChanges: metadataMemoryChanges ?? message.memoryChanges,
                memoryChangesRevealPending: message.memoryChangesRevealPending ?? shouldRevealMetadataChanges,
                memoryChangesRevealToken: message.memoryChangesRevealToken ?? revealToken,
                durationMs: event.data.durationMs,
                thinkingDurationMs: thinkingDisplayedLengthRef.current >= thinkingRawContentRef.current.length
                  && message.thinkingStartedAt
                  && !message.thinkingDurationMs
                  ? Date.now() - message.thinkingStartedAt
                  : message.thinkingDurationMs,
              };
            }));
            startRevealTimer(assistantId, streamRun, controller.signal);
            if (
              thinkingDisplayedLengthRef.current >= thinkingRawContentRef.current.length
              && streamDisplayedLengthRef.current >= streamRawContentRef.current.length
            ) {
              finalizeStreamMessage(assistantId);
            }
          }
        },
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted || streamRunRef.current !== streamRun) return;

      unregisterStreamStopper();
      if (streamStopperCleanupRef.current === unregisterStreamStopper) {
        streamStopperCleanupRef.current = null;
      }
      flushBufferedStreamUi(new Set(topicRoleRetryingRef.current));
      flushThinkingStreamUi(assistantId);
      resetStreamAnimationState();
      setChatError(error instanceof Error ? error.message : '问答失败');
      setMessages((current) => current.flatMap((message) => (
        message.id === assistantId
          && !message.content
          && !message.thinkingContent
          && !message.topicRoleCards?.some((card) => card.content)
          ? []
          : [message.id === assistantId ? { ...message, streaming: false } : message]
      )));
    } finally {
      if (!streamDonePayloadRef.current) {
        unregisterStreamStopper();
        if (streamStopperCleanupRef.current === unregisterStreamStopper) {
          streamStopperCleanupRef.current = null;
        }
      }
      if (streamAbortRef.current === controller && streamRunRef.current === streamRun) {
        streamAbortRef.current = null;
        setSending(false);
      }
    }
  }

  const handleSaveNote = async (message: LocalMessage) => {
    if (
      message.role !== 'assistant'
      || message.streaming
      || !message.content.trim()
      || message.saveNoteStatus === 'saving'
      || message.saveNoteStatus === 'saved'
    ) return;

    setMessages((current) => current.map((item) => (
      item.id === message.id
        ? { ...item, saveNoteStatus: 'saving', saveNoteError: undefined }
        : item
    )));

    try {
      const note = await createNoteFromAssistantAnswer(message.id);
      setMessages((current) => current.map((item) => (
        item.id === message.id
          ? { ...item, saveNoteStatus: 'saved', savedNoteId: note.id, saveNoteError: undefined }
          : item
      )));
      setSavedNoteDialogId(note.id);
    } catch {
      setMessages((current) => current.map((item) => (
        item.id === message.id
          ? { ...item, saveNoteStatus: 'error', saveNoteError: '保存失败，请重试' }
          : item
      )));
    }
  };

  const handleCopyAnswer = async (message: LocalMessage) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedMessageId(message.id);
    } catch {
      setCopiedMessageId(null);
    }
  };

  const handleFeedback = (messageId: string, feedback: 'like' | 'dislike') => {
    setMessages((current) => current.map((message) => (
      message.id === messageId
        ? { ...message, feedback: message.feedback === feedback ? undefined : feedback }
        : message
    )));
  };


  const selectedSkillLabel = selectedSkills.length === 0
    ? null
    : selectedSkills.length === 1
      ? selectedSkills[0].name
      : `已选${selectedSkills.length}个技能`;
  const allTopicParticipantsSelected = skills.every((skill) => (
    selectedSkills.some((item) => item.id === skill.id)
  )) && TOPIC_SYSTEM_ROLE_OPTIONS.every((role) => selectedTopicRoleIds.includes(role.id));
  const showWelcome = messages.length === 0;
  const datePresetLabel = scopeSelection.mode === 'filter' && scopeSelection.datePreset !== 'any'
    ? SCOPE_DATE_PRESETS.find((p) => p.value === scopeSelection.datePreset)?.label
    : null;
  const hasCustomTopicTagScope = Boolean(
    topicId
    && scopeSelection.mode === 'filter'
    && (
      scopeSelection.tags.length !== topicTags.length
      || scopeSelection.tags.some((tag) => !topicTags.includes(tag))
    ),
  );
  const tagScopeLabel = topicId
    ? hasCustomTopicTagScope
      ? `标签：${scopeSelection.tags.length > 0 ? scopeSelection.tags.join('、') : '未选择'}`
      : null
    : scopeSelection.tags.length > 0
      ? `标签：${scopeSelection.tags.join('、')}`
      : null;
  const scopeLabels = [
    scopeSelection.title?.trim()
      ? { dimension: 'title' as const, label: `标题：${scopeSelection.title.trim()}` }
      : null,
    tagScopeLabel
      ? { dimension: 'tags' as const, label: tagScopeLabel }
      : null,
    datePresetLabel
      ? { dimension: 'date' as const, label: `时间：${datePresetLabel}` }
      : null,
  ].filter((item): item is { dimension: ScopeFilterDimension; label: string } => item !== null);

  const renderArchiveReferenceDetail = () => {
    if (!selectedArchiveReference) return null;

    return (
      <>
        <div className="investment-assistant-archive-reference-topic">
          <div className="investment-assistant-archive-reference-topic-label">
            <strong>{selectedArchiveReference.topicTitle}</strong>
          </div>
          <div className="investment-assistant-archive-reference-topic-meta">
            <span>{formatArchiveReferenceRange(selectedArchiveReference.startedAt, selectedArchiveReference.endedAt)}</span>
          </div>
          {selectedArchiveReference.topicSummary && (
            <p>{selectedArchiveReference.topicSummary}</p>
          )}
        </div>

        {archiveSessionLoading && (
          <div className="investment-assistant-recall-state">
            <Loader2 className="spin" size={18} />
            <span>正在加载历史会话...</span>
          </div>
        )}
        {!archiveSessionLoading && archiveSessionError && (
          <div className="investment-assistant-recall-state error">{archiveSessionError}</div>
        )}
        {!archiveSessionLoading && !archiveSessionError && archiveSession && (
          <div className="investment-assistant-archive-reference-messages">
            {archiveSession.items.map((archiveMessage, index) => {
              const highlighted = isArchiveTopicMessage(
                archiveSession.items,
                index,
                selectedArchiveReference.roundIds,
              );
              return (
                <div
                  key={archiveMessage.id}
                  className={`investment-assistant-archive-reference-message ${archiveMessage.role}${highlighted ? ' is-highlighted' : ''}`}
                >
                  <div className="investment-assistant-archive-reference-role">
                    {archiveMessage.role === 'user' ? '我' : '投资助手'}
                  </div>
                  <Markdown
                    source={archiveMessage.role === 'assistant'
                      ? stripReferenceLabels(archiveMessage.content)
                      : archiveMessage.content}
                  />
                </div>
              );
            })}
          </div>
        )}
      </>
    );
  };

  return (
    <>
      {typeof header === 'function' ? header({
        openNewSession: resetSheetState,
        isSending: sending,
        isStreaming,
        snapshot: buildSnapshot(),
      }) : header}
        <div className="investment-assistant-body" ref={bodyRef}>
          {showWelcome ? (
            welcomeContent ? <>{typeof welcomeContent === 'function' ? welcomeContent(handleSuggestionClick) : welcomeContent}</> : (
            <>
              <p className="investment-assistant-greeting">Hi，我是您的投资助手。</p>
              <div className="investment-assistant-suggestions">
                {SUGGESTIONS.map((text, index) => (
                  <button
                    key={index}
                    className="investment-assistant-suggestion"
                    onClick={() => handleSuggestionClick(text)}
                    type="button"
                  >
                    {text}
                  </button>
                ))}
              </div>
            </>
            )
          ) : (
            <div className="investment-assistant-messages">
              {messages.map((message) => (
                <div
                  key={message.id}
                  data-message-id={message.id}
                  className={`investment-assistant-message-row ${message.role}${message.id === focusMessageId ? ' memory-query-focus' : ''}`}
                >
                  {message.role === 'assistant' && (
                    <div className="investment-assistant-message-meta">
                      <img className="investment-assistant-message-avatar" src={investmentAssistantAvatar} alt="" aria-hidden="true" />
                      {message.memoryChanges && message.memoryChanges.length > 0 && (
                        <div
                          className={`investment-assistant-memory-changes${message.memoryChangesRevealPending ? ' is-revealing' : ''}`}
                          role="status"
                          aria-label="本轮记忆变更"
                        >
                          {message.memoryChanges.map((change, index) => (
                            <span
                              key={`${change.operation}-${change.category}-${index}`}
                              className={`investment-assistant-memory-change ${change.operation}`}
                            >
                              {formatMemoryChange(change)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="investment-assistant-message-bubble">
                    {message.role === 'assistant' && message.progressStatus && (
                      <div className={`investment-assistant-rag-progress${message.progressStatus === '回答已完成' ? ' done' : ''}${message.progressExpanded === false ? '' : ' expanded'}`}>
                        <>
                          <div className="investment-assistant-process-card-title">问答流程</div>
                          <button
                            className="investment-assistant-rag-progress-summary"
                            onClick={() => toggleProgressFlow(message.id)}
                            type="button"
                          >
                            <span className="investment-assistant-rag-progress-status">
                              {!message.streaming && <span className="investment-assistant-rag-progress-check">✓</span>}
                              <span>{message.progressStatus}</span>
                              {!message.streaming && typeof message.durationMs === 'number' && (
                                <span className="investment-assistant-rag-progress-duration">
                                  · 用时 {formatDuration(message.durationMs)}
                                </span>
                              )}
                            </span>
                            <span className="investment-assistant-rag-progress-action">
                              {message.progressExpanded === false ? '查看过程' : '收起'}
                              <ChevronDown className="investment-assistant-rag-progress-flow-chevron" size={15} />
                            </span>
                          </button>
                          {message.progressExpanded !== false && (
                            <div className="investment-assistant-rag-progress-flow-list">
                              {getProgressFlowNodes(message).map((node) => {
                                const content = (
                                  <>
                                    {node.current ? <Loader2 className="investment-assistant-rag-progress-flow-spinner spin" size={14} /> : <span className="investment-assistant-rag-progress-flow-check">✓</span>}
                                    <span>{node.label}</span>
                                  </>
                                );
                                if (node.key === 'roles' && message.topicRoleCards?.length) {
                                  return (
                                    <React.Fragment key={node.key}>
                                      <button
                                        className={`investment-assistant-rag-progress-flow-item investment-assistant-rag-progress-flow-button investment-assistant-role-progress-toggle${node.current ? ' current' : ''}`}
                                        onClick={() => toggleRoleProgress(message.id)}
                                        aria-expanded={Boolean(message.roleProgressExpanded)}
                                        aria-label={message.roleProgressExpanded ? '收起多视角分析进度' : '查看多视角分析进度'}
                                        type="button"
                                      >
                                        {content}
                                        <ChevronDown className="investment-assistant-role-progress-chevron" size={14} />
                                      </button>
                                      {message.roleProgressExpanded && (
                                        <div className="investment-assistant-role-progress-children">
                                          {message.topicRoleCards.map((card) => {
                                            const avatar = getTopicRoleAvatar(card);
                                            return (
                                              <div className={`investment-assistant-role-progress-child ${card.status}`} key={card.roleId}>
                                                <span className={`investment-assistant-role-progress-child-avatar${avatar ? ' has-avatar' : ''}`}>
                                                  {avatar ? (
                                                    <img src={avatar} alt="" aria-hidden="true" />
                                                  ) : (
                                                    card.roleId.startsWith('financial_skill:') ? '技' : '研'
                                                  )}
                                                </span>
                                                <span className="investment-assistant-role-progress-child-name">{getTopicRoleDisplayName(card)}</span>
                                                <span className="investment-assistant-role-progress-child-state">
                                                  {card.status === 'waiting' && <><span className="investment-assistant-role-progress-child-dot" />等待中</>}
                                                  {card.status === 'running' && <><Loader2 className="spin" size={12} />分析中</>}
                                                  {card.status === 'done' && <><Check size={12} strokeWidth={2.6} />已完成</>}
                                                  {card.status === 'error' && <><XIcon size={12} strokeWidth={2.6} />未完成</>}
                                                </span>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </React.Fragment>
                                  );
                                }
                                if (node.current) {
                                  return (
                                    <div key={node.key} className="investment-assistant-rag-progress-flow-item current">
                                      {content}
                                    </div>
                                  );
                                }
                                return (
                                  <div key={node.key} className="investment-assistant-rag-progress-flow-item">
                                    {content}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </>
                      </div>
                    )}
                    {message.role === 'assistant' && message.topicRoleCards && message.topicRoleCards.length > 0 && (
                      <div className="topic-role-section">
                        <section className={`topic-role-group ${getTopicRoleGroupState(message.topicRoleCards)}${message.topicRolesExpanded === false ? '' : ' expanded'}`}>
                          <button
                            className="topic-role-group-summary"
                            type="button"
                            onClick={() => toggleTopicRoles(message.id)}
                            aria-expanded={message.topicRolesExpanded !== false}
                            aria-label={message.topicRolesExpanded === false ? '展开多角色分析' : '收起多角色分析'}
                          >
                            <span className="topic-role-group-heading">
                              <strong>多角色分析</strong>
                              <small>{formatTopicRoleGroupCaption(message.topicRoleCards, message.topicRoleDurationMs)}</small>
                            </span>
                            <span className="topic-role-group-meta">
                              <span className="topic-role-group-action">
                                {message.topicRolesExpanded === false ? '查看分析' : '收起'}
                                <ChevronDown className="topic-role-group-chevron" size={15} />
                              </span>
                            </span>
                          </button>
                          {message.topicRolesExpanded !== false && (
                            <div className="topic-role-cards">
                              {message.topicRoleCards.map((card) => {
                                const avatar = getTopicRoleAvatar(card);
                                return (
                                  <details
                                    className={`topic-role-card ${card.status}`}
                                    key={card.roleId}
                                    ref={(element) => {
                                      const key = `${message.id}:${card.roleId}`;
                                      if (element) topicRoleCardRefs.current.set(key, element);
                                      else topicRoleCardRefs.current.delete(key);
                                    }}
                                    open={card.topicRoleExpanded === true}
                                  >
                                  <summary
                                    onClick={(event) => {
                                      event.preventDefault();
                                      toggleTopicRoleCard(message.id, card.roleId, card.topicRoleExpanded !== true);
                                    }}
                                  >
                                    <span className={`topic-role-card-icon${avatar ? ' has-avatar' : ''}`}>
                                      {avatar ? (
                                        <img src={avatar} alt="" aria-hidden="true" />
                                      ) : (
                                        card.roleId.startsWith('financial_skill:') ? '技' : '研'
                                      )}
                                    </span>
                                    <span className="topic-role-card-heading">
                                      <span className="topic-role-card-heading-title">
                                        <strong>{getTopicRoleDisplayName(card)}</strong>
                                        {(card.status === 'done' || card.status === 'running') && (
                                          <span className={`topic-role-card-token-count is-${card.status === 'done'
                                            ? 'done'
                                            : card.phase === 'answering' ? 'answering' : 'thinking'}`}>
                                            {card.status === 'done' ? (
                                              <>
                                                <span className="topic-role-complete-icon" aria-hidden="true">
                                                  <Check strokeWidth={3} />
                                                </span>
                                                已生成 · {formatCharacterCount(card.outputTokens ?? 0)}
                                              </>
                                            ) : card.phase === 'answering' ? (
                                              <>
                                                <Sparkles className="topic-role-generation-sparkle" aria-hidden="true" strokeWidth={2.3} />
                                                生成中 · {formatCharacterCount(card.outputTokens ?? 0)}
                                              </>
                                            ) : (
                                              <>
                                                <span className="twemoji--brain" aria-hidden="true" />
                                                分析中 · {formatCharacterCount(card.thinkingTokens ?? 0)}
                                              </>
                                            )}
                                          </span>
                                        )}
                                      </span>
                                      <small>{card.description}</small>
                                    </span>
                                    <span className="topic-role-card-meta">
                                      <span className="topic-role-card-status" aria-live="polite">
                                        {card.status === 'waiting' && <><span className="topic-role-card-status-dot" />等待中</>}
                                        {(card.status === 'running' || card.status === 'done') && (
                                          card.topicRoleExpanded === true ? '收起' : '查看内容'
                                        )}
                                        {card.status === 'error' && <><XIcon size={12} strokeWidth={2.6} />生成失败</>}
                                      </span>
                                      <ChevronDown className="topic-role-card-chevron" size={17} />
                                    </span>
                                  </summary>
                                  <div className="topic-role-card-body">
                                    {(card.thinkingContent || (card.status === 'running' && card.phase !== 'answering')) && (
                                      <div className={`topic-role-thinking${card.thinkingExpanded === true ? ' expanded' : ''}`}>
                                        <button
                                          className="topic-role-thinking-header"
                                          type="button"
                                          onClick={() => toggleTopicRoleThinking(message.id, card.roleId)}
                                          aria-expanded={card.thinkingExpanded === true}
                                          aria-label={`${card.thinkingExpanded === true ? '收起' : '查看'}${getTopicRoleDisplayName(card)}思考过程`}
                                        >
                                          <span className="topic-role-thinking-title">
                                            <Atom size={14} />
                                            {card.status === 'running' && card.phase !== 'answering' ? '分析中' : '已思考'}
                                          </span>
                                          <span className="topic-role-thinking-action">
                                            {card.thinkingExpanded === true ? '收起' : '查看思考'}
                                            <ChevronDown className="topic-role-thinking-chevron" size={14} />
                                          </span>
                                        </button>
                                        {card.thinkingExpanded === true && (
                                          <div className="topic-role-thinking-body">
                                            {card.thinkingContent ? (
                                              <Markdown
                                                source={card.thinkingContent}
                                                citations={message.citations}
                                                archiveReferences={message.chatArchiveReferences}
                                                onCitationClick={openRecallNoteFromAnswer}
                                                onCitationGroupClick={openCitationGroupFromAnswer}
                                                onArchiveReferenceClick={openArchiveReferenceFromAnswer}
                                                onArchiveReferenceGroupClick={openArchiveReferenceGroupFromAnswer}
                                              />
                                            ) : (
                                              <span>正在展开思考...</span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    {card.content ? (
                                      <Markdown
                                        className="assistant-answer-markdown topic-role-card-markdown"
                                        source={card.content}
                                        citations={message.citations}
                                        archiveReferences={message.chatArchiveReferences}
                                        onCitationClick={openRecallNoteFromAnswer}
                                        onCitationGroupClick={openCitationGroupFromAnswer}
                                        onArchiveReferenceClick={openArchiveReferenceFromAnswer}
                                        onArchiveReferenceGroupClick={openArchiveReferenceGroupFromAnswer}
                                      />
                                    ) : (
                                      card.status === 'error'
                                        ? <span>{card.error ?? '生成失败'}</span>
                                        : card.phase === 'answering' && <span>正在生成答案...</span>
                                    )}
                                  </div>
                                  </details>
                                );
                              })}
                            </div>
                          )}
                        </section>
                      </div>
                    )}
                    {message.role === 'assistant' && hasThinkingOutput(message) && hasStartedAnswerGeneration(message.progressStatus) && (
                      <div className={`investment-assistant-thinking-panel${message.thinkingExpanded ? ' expanded' : ''}`}>
                        <button
                          className="investment-assistant-thinking-panel-header"
                          onClick={() => toggleThinkingPanel(message.id)}
                          type="button"
                        >
                          <span className="investment-assistant-thinking-panel-title">
                            <Atom size={15} />
                            {message.streaming && typeof message.thinkingDurationMs !== 'number' ? '思考中' : '已思考'}
                          </span>
                          {typeof message.thinkingDurationMs === 'number' && (
                            <span className="investment-assistant-thinking-panel-duration">
                              用时 {formatThinkingSeconds(message.thinkingDurationMs)}
                            </span>
                          )}
                          <span className="investment-assistant-thinking-panel-action">
                            {message.thinkingExpanded ? '收起' : '查看思考'}
                            <ChevronDown className="investment-assistant-thinking-panel-chevron" size={15} />
                          </span>
                        </button>
                        {message.thinkingExpanded && (
                          <div className="investment-assistant-thinking-panel-body">
                            {message.thinkingContent ? (
                              <Markdown
                                source={message.thinkingContent}
                                citations={message.citations}
                                archiveReferences={message.chatArchiveReferences}
                                onCitationClick={openRecallNoteFromAnswer}
                                onCitationGroupClick={openCitationGroupFromAnswer}
                                onArchiveReferenceClick={openArchiveReferenceFromAnswer}
                                onArchiveReferenceGroupClick={openArchiveReferenceGroupFromAnswer}
                              />
                            ) : (
                              <span>{message.streaming ? '投资助手正在展开推理...' : '该历史会话未保存思考内容'}</span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {message.content ? (
                      message.role === 'assistant' ? (
                        <StructuredAnswer
                          source={message.content}
                          citations={message.citations}
                          archiveReferences={message.chatArchiveReferences}
                          streaming={message.streaming}
                          onCitationClick={openRecallNoteFromAnswer}
                          onCitationGroupClick={openCitationGroupFromAnswer}
                          onArchiveReferenceClick={openArchiveReferenceFromAnswer}
                          onArchiveReferenceGroupClick={openArchiveReferenceGroupFromAnswer}
                        />
                      ) : (
                        <Markdown source={message.content} citations={message.citations} onCitationClick={openRecallNoteFromAnswer} />
                      )
                    ) : (
                      !message.progressStatus ? <span className="investment-assistant-thinking">投资助手正在检索笔记...</span> : null
                    )}
                    {!topicId && message.role === 'assistant' && !message.streaming && message.topicSuggestions && message.topicSuggestions.length > 0 && (
                      <section className="investment-assistant-topic-suggestions" aria-label="相关投资专题">
                        <div className="investment-assistant-topic-suggestions-heading">
                          <strong>相关专题</strong>
                        </div>
                        <div className="investment-assistant-topic-suggestion-list">
                          {message.topicSuggestions.map((suggestion) => (
                            <button
                              className="investment-assistant-topic-suggestion-card"
                              key={suggestion.topicId}
                              type="button"
                              onClick={() => onOpenTopicNotes?.(suggestion.topicId, buildSnapshot())}
                              aria-label={`进入专题：${suggestion.name}`}
                            >
                              <span className="investment-assistant-topic-suggestion-main">
                                <strong>{suggestion.name}</strong>
                                <span className="investment-assistant-topic-suggestion-tags">
                                  {suggestion.tags.length > 0
                                    ? suggestion.tags.map((tag) => <small key={tag}>{tag}</small>)
                                    : <small>暂无标签</small>}
                                </span>
                              </span>
                              <ChevronLeft className="investment-assistant-topic-suggestion-arrow" size={18} aria-hidden="true" />
                            </button>
                          ))}
                        </div>
                      </section>
                    )}
                    {message.role === 'assistant' && message.content && !message.streaming && (
                      <div className="investment-assistant-answer-footer">
                        <div className="investment-assistant-answer-actions" aria-label="回答操作">
                          <div className="investment-assistant-answer-actions-primary">
                            <button
                              className="investment-assistant-answer-action-button"
                              onClick={() => void handleCopyAnswer(message)}
                              type="button"
                              aria-label={copiedMessageId === message.id ? '已复制回答' : '复制回答'}
                              title={copiedMessageId === message.id ? '已复制' : '复制'}
                            >
                              {copiedMessageId === message.id ? <Check size={18} /> : <Copy size={18} />}
                            </button>
                            <button
                              className={`investment-assistant-answer-action-button feedback like${message.feedback === 'like' ? ' selected' : ''}`}
                              onClick={() => handleFeedback(message.id, 'like')}
                              type="button"
                              aria-label="点赞回答"
                              aria-pressed={message.feedback === 'like'}
                              title="点赞"
                            >
                              <ThumbsUp size={18} fill={message.feedback === 'like' ? 'currentColor' : 'none'} />
                            </button>
                            <button
                              className={`investment-assistant-answer-action-button feedback dislike${message.feedback === 'dislike' ? ' selected' : ''}`}
                              onClick={() => handleFeedback(message.id, 'dislike')}
                              type="button"
                              aria-label="点踩回答"
                              aria-pressed={message.feedback === 'dislike'}
                              title="点踩"
                            >
                              <ThumbsDown size={18} fill={message.feedback === 'dislike' ? 'currentColor' : 'none'} />
                            </button>
                            <button
                              className="investment-assistant-note-sources-button"
                              onClick={() => openRecallSheet(message)}
                              disabled={!message.citations?.length && !message.chatArchiveReferences?.length}
                              type="button"
                              aria-label={`来源，共 ${getAnswerSourceCount(message)} 项`}
                              title="来源"
                            >
                              <span className="line-md--link" aria-hidden="true" />
                              <span>来源</span>
                            </button>
                          </div>
                        </div>
                        <div className="investment-assistant-answer-note-action">
                          <button
                            className={`investment-assistant-save-note-button${message.saveNoteStatus === 'saved' ? ' saved' : ''}`}
                            onClick={() => void handleSaveNote(message)}
                            disabled={message.saveNoteStatus === 'saving' || message.saveNoteStatus === 'saved'}
                            type="button"
                            aria-label={
                              message.saveNoteStatus === 'saving'
                                ? '正在保存笔记'
                                : message.saveNoteStatus === 'saved'
                                  ? '笔记已保存'
                                  : message.saveNoteStatus === 'error'
                                    ? '重试保存笔记'
                                    : '保存笔记'
                            }
                          >
                            {message.saveNoteStatus === 'saving' ? (
                              <Loader2 className="spin" size={17} />
                            ) : message.saveNoteStatus === 'saved' ? (
                              <Check size={17} strokeWidth={2.4} />
                            ) : (
                              <Plus size={18} strokeWidth={2.3} />
                            )}
                            <span>
                              {message.saveNoteStatus === 'saving'
                                ? '保存中'
                                : message.saveNoteStatus === 'saved'
                                  ? '已保存'
                                  : '保存笔记'}
                            </span>
                          </button>
                          {message.saveNoteError && (
                            <span className="investment-assistant-save-note-error">{message.saveNoteError}</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="investment-assistant-input-bar">
          {chatError && (
            <div className="investment-assistant-chat-error">
              <span>{chatError}</span>
              {lastQuestion && (
                <button onClick={() => handleSend(lastQuestion)} disabled={sending} type="button">重试</button>
              )}
            </div>
          )}

          {selectedNotes.length > 0 && (
            <div className="investment-assistant-selected-notes">
              <div className="investment-assistant-selected-notes-header">
                <button className="investment-assistant-selected-notes-label" onClick={() => setScopeOpen(true)} type="button">
                  已选择笔记（{selectedNotes.length}）
                </button>
                <button
                  className="investment-assistant-selected-notes-clear"
                  onClick={handleClearNotes}
                  type="button"
                >
                  清空
                </button>
              </div>
              <div className="investment-assistant-selected-notes-chips">
                {selectedNotes.map((note) => (
                  <span key={note.id} className="investment-assistant-note-chip">
                    <span className="investment-assistant-note-chip-title">{note.title}</span>
                    <button
                      className="investment-assistant-note-chip-remove"
                      onClick={() => handleRemoveNote(note.id)}
                      type="button"
                      aria-label={`移除${note.title}`}
                    >
                      <XIcon size={12} strokeWidth={2.5} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {selectedNotes.length === 0 && scopeSelection.mode === 'filter' && scopeLabels.length > 0 && (
            <div className="investment-assistant-selected-notes">
              <div className="investment-assistant-selected-notes-header">
                <button className="investment-assistant-selected-notes-label" onClick={() => setScopeOpen(true)} type="button">
                  条件筛选（{scopeLabels.length}）
                </button>
                <button
                  className="investment-assistant-selected-notes-clear"
                  onClick={handleClearFilters}
                  type="button"
                >
                  清空
                </button>
              </div>
              <div className="investment-assistant-selected-notes-chips">
                {scopeLabels.map((item) => (
                  <span key={item.dimension} className="investment-assistant-note-chip">
                    <span className="investment-assistant-note-chip-title">{item.label}</span>
                    <button
                      className="investment-assistant-note-chip-remove"
                      onClick={() => handleRemoveFilter(item.dimension)}
                      type="button"
                      aria-label={`删除${item.dimension === 'title' ? '标题' : item.dimension === 'tags' ? '标签' : '时间'}筛选条件`}
                    >
                      <XIcon size={12} strokeWidth={2.5} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className={`investment-assistant-input-row${voiceMode ? ' voice-mode' : ''}`}>
            {voiceMode ? (
              <button
                className="investment-assistant-tool investment-assistant-circle investment-assistant-keyboard-toggle"
                type="button"
                onClick={closeVoiceInput}
                aria-label="切换到文字输入"
                title="文字输入"
              >
                <KeyboardGridIcon />
              </button>
            ) : input.length === 0 ? (
              <button
                className="investment-assistant-tool investment-assistant-circle investment-assistant-voice-toggle"
                type="button"
                onClick={openVoiceInput}
                aria-label="切换到语音输入"
                title="语音输入"
              >
                <AudioLines size={18} strokeWidth={2.4} />
              </button>
            ) : null}

            {voiceMode ? (
              <button
                className={`investment-assistant-press-to-talk${voiceAsr.status !== 'idle' ? ' active' : ''}${voiceCancelHint ? ' cancelling' : ''}`}
                type="button"
                aria-label={voiceAsr.status === 'processing' ? '正在识别语音' : '按住说话'}
                onPointerDown={handleVoicePointerDown}
                onPointerMove={handleVoicePointerMove}
                onPointerUp={(event) => finishVoiceInput(event)}
                onPointerCancel={(event) => finishVoiceInput(event, true)}
                onContextMenu={(event) => event.preventDefault()}
                disabled={voiceAsr.status === 'processing'}
              >
                {voiceAsr.status === 'idle' ? (
                  <span>按住说话</span>
                ) : voiceAsr.status === 'processing' ? (
                  <span className="investment-assistant-voice-processing">
                    <Loader2 className="spin" size={17} />
                    正在识别...
                  </span>
                ) : (
                  <span className="investment-assistant-voice-recording">
                    <span className="investment-assistant-voice-instruction">
                      {voiceCancelHint ? '松手取消' : '松手发送，上滑取消'}
                    </span>
                    <span className="investment-assistant-voice-wave" aria-hidden="true">
                      {Array.from({ length: 36 }, (_, index) => (
                        <i key={index} style={{ '--voice-bar': index } as React.CSSProperties} />
                      ))}
                    </span>
                    {voiceAsr.liveText && <span className="investment-assistant-voice-live-text">{voiceAsr.liveText}</span>}
                  </span>
                )}
              </button>
            ) : (
              <textarea
                ref={inputRef}
                className="investment-assistant-input"
                rows={1}
                placeholder={isStreaming ? '可继续输入，回答完成后发送' : inputPlaceholder ?? '投资问题尽管问我'}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  resizeComposerInput(e.currentTarget);
                }}
                onFocus={(e) => {
                  inputFocusViewportHeightRef.current = Math.max(
                    inputFocusViewportHeightRef.current,
                    getMobileViewportHeight(),
                  );
                  resizeComposerInput(e.currentTarget);
                  onInputFocusChange?.(true, inputFocusViewportHeightRef.current);
                }}
                onBlur={() => {
                  restoreMobileViewportAfterKeyboardDismissal(inputFocusViewportHeightRef.current);
                  // Keep the keyboard-sized sheet in place until the current
                  // tap/click has finished. Otherwise Safari can move the send
                  // button before its click is dispatched and retarget the tap
                  // to the transparent overlay, which closes the assistant.
                  window.setTimeout(() => {
                    if (document.activeElement !== inputRef.current) {
                      onInputFocusChange?.(false);
                    }
                  }, 0);
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  if (!isStreaming) void handleSend();
                }}
                autoComplete="off"
                enterKeyHint="send"
              />
            )}
          </div>

          {voiceError && <div className="investment-assistant-voice-error" role="alert">{voiceError}</div>}

          <div className="investment-assistant-toolbar">
            <div className="investment-assistant-tool-slot">
              <button
                className={`investment-assistant-tool investment-assistant-deep-think${deepThink ? ' active' : ''}`}
                onClick={() => setDeepThink((v) => !v)}
                type="button"
              >
                <Zap size={14} strokeWidth={2.5} />
                <span>深度思考</span>
              </button>
            </div>

            <div className="investment-assistant-topic-picker" ref={researchTopicPickerRef}>
              {topicId && onClearTopic ? (
                <div className={`investment-assistant-skill-control investment-assistant-topic-control${researchTopicPanelOpen ? ' panel-open' : ''}`}>
                  <button
                    className="investment-assistant-skill-trigger"
                    onClick={handleResearchTopicPanelToggle}
                    type="button"
                    aria-label={`切换研究专题，当前${topicName ?? '专题研究'}`}
                    aria-expanded={researchTopicPanelOpen}
                    aria-haspopup="listbox"
                  >
                    <span className="investment-assistant-skill-trigger-label">专题研究</span>
                  </button>
                  <button
                    className="investment-assistant-skill-clear"
                    onClick={() => {
                      setResearchTopicPanelOpen(false);
                      onClearTopic();
                    }}
                    type="button"
                    aria-label={`关闭专题研究${topicName ?? ''}`}
                    title="关闭专题研究"
                  >
                    <XIcon size={13} strokeWidth={2.5} />
                  </button>
                </div>
              ) : (
                <button
                  className={`investment-assistant-tool investment-assistant-dropdown investment-assistant-topic-trigger${researchTopicPanelOpen || topicId ? ' active' : ''}`}
                  onClick={handleResearchTopicPanelToggle}
                  type="button"
                  aria-expanded={researchTopicPanelOpen}
                  aria-haspopup="listbox"
                >
                  <span>专题研究</span>
                  <ChevronDown size={14} strokeWidth={2.5} />
                </button>
              )}

              {researchTopicPanelOpen && (
                <div className="investment-assistant-skill-panel investment-assistant-topic-panel" role="listbox" aria-label="选择研究专题">
                  {researchTopicsLoading && researchTopics.length === 0 && (
                    <div className="investment-assistant-skill-empty"><Loader2 className="spin" size={15} />加载中...</div>
                  )}
                  {!researchTopicsLoading && researchTopicsError && (
                    <button
                      className="investment-assistant-skill-empty investment-assistant-skill-error investment-assistant-topic-retry"
                      type="button"
                      onClick={() => void loadResearchTopics()}
                    >
                      加载失败，点击重试
                    </button>
                  )}
                  {!researchTopicsLoading && !researchTopicsError && researchTopics.length === 0 && (
                    <div className="investment-assistant-skill-empty">暂无研究专题</div>
                  )}
                  {!researchTopicsError && researchTopics.map((topic) => (
                    <button
                      key={topic.id}
                      className={`investment-assistant-skill-item${topic.id === topicId ? ' active' : ''}`}
                      onClick={() => handleResearchTopicSelect(topic)}
                      type="button"
                      role="option"
                      aria-selected={topic.id === topicId}
                    >
                      <span className="investment-assistant-skill-item-name">{topic.name}</span>
                      <span className="investment-assistant-skill-item-desc">
                        {topic.tags.length > 0 ? topic.tags.join(' · ') : '暂无标签'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="investment-assistant-skill-picker" ref={skillPickerRef}>
              {topicId ? (
                <button
                  className={`investment-assistant-tool investment-assistant-dropdown${topicRoleAutoRecommend || selectedSkills.length > 0 || selectedTopicRoleIds.length > 0 ? ' active' : ''}`}
                  onClick={() => {
                    setTopicParticipantPickerOpen((current) => !current);
                    setSkillPanelOpen(false);
                    setResearchTopicPanelOpen(false);
                  }}
                  type="button"
                  aria-label="投资技能"
                >
                  <span>投资技能</span>
                  <ChevronDown size={14} strokeWidth={2.5} />
                </button>
              ) : selectedSkills.length > 0 && selectedSkillLabel ? (
                <div className={`investment-assistant-skill-control investment-assistant-investment-skill-control${skillPanelOpen ? ' panel-open' : ''}`}>
                  <button
                    className="investment-assistant-skill-trigger investment-assistant-investment-skill-trigger"
                    onClick={() => {
                      setSkillPanelOpen((v) => !v);
                      setResearchTopicPanelOpen(false);
                    }}
                    type="button"
                    aria-label={`切换投资技能，当前${selectedSkills.map((skill) => skill.name).join('、')}`}
                    title={selectedSkillLabel}
                  >
                    <span className="investment-assistant-skill-trigger-label">{selectedSkillLabel}</span>
                  </button>
                  <button
                    className="investment-assistant-skill-clear"
                    onClick={handleSkillClear}
                    type="button"
                    aria-label={`删除已选投资技能${selectedSkills.map((skill) => skill.name).join('、')}`}
                    title="删除已选投资技能"
                  >
                    <XIcon size={13} strokeWidth={2.5} />
                  </button>
                </div>
              ) : (
                <button
                  className={`investment-assistant-tool investment-assistant-dropdown${skillPanelOpen ? ' active' : ''}`}
                  onClick={() => {
                    setSkillPanelOpen((v) => !v);
                    setResearchTopicPanelOpen(false);
                  }}
                  type="button"
                >
                  <span>投资技能</span>
                  <ChevronDown size={14} strokeWidth={2.5} />
                </button>
              )}

              {topicId && (
                <TopicParticipantPicker
                  open={topicParticipantPickerOpen}
                  autoRecommend={topicRoleAutoRecommend}
                  skills={skills}
                  roles={TOPIC_SYSTEM_ROLE_OPTIONS}
                  selectedSkillIds={selectedSkills.map((skill) => skill.id)}
                  selectedRoleIds={selectedTopicRoleIds}
                  allSelected={allTopicParticipantsSelected}
                  loading={skillsLoading}
                  error={skillsError}
                  onAutoRecommendChange={handleTopicAutoRecommendChange}
                  onToggleSkill={handleSkillSelect}
                  onToggleRole={handleTopicRoleSelect}
                  onToggleAll={handleTopicToggleAll}
                  onRetry={() => void loadSkills()}
                  onClose={() => setTopicParticipantPickerOpen(false)}
                  getSkillAvatar={getFinancialSkillAvatar}
                  getRoleAvatar={getResearchRoleAvatar}
                />
              )}

              {!topicId && skillPanelOpen && (
                <div className="investment-assistant-skill-panel investment-assistant-investment-skill-panel">
                  {skillsLoading && <div className="investment-assistant-skill-empty">加载中...</div>}
                  {skillsError && <div className="investment-assistant-skill-empty investment-assistant-skill-error">{skillsError}</div>}
                  {!skillsLoading && !skillsError && skills.length === 0 && <div className="investment-assistant-skill-empty">暂无可用技能</div>}
                  {!skillsLoading && !skillsError && skills.map((skill) => (
                    <button
                      key={skill.id}
                      className={`investment-assistant-skill-item investment-assistant-investment-skill-item${selectedSkills.some((item) => item.id === skill.id) ? ' active' : ''}`}
                      onClick={() => handleSkillSelect(skill)}
                      type="button"
                      aria-pressed={selectedSkills.some((item) => item.id === skill.id)}
                    >
                      <span className="investment-assistant-investment-skill-main">
                        {getFinancialSkillAvatar(skill) && (
                          <img
                            className="investment-assistant-investment-skill-avatar"
                            src={getFinancialSkillAvatar(skill)}
                            alt=""
                            aria-hidden="true"
                          />
                        )}
                        <span className="investment-assistant-skill-item-name">{skill.name}</span>
                      </span>
                      {selectedSkills.some((item) => item.id === skill.id) && (
                        <Check className="investment-assistant-investment-skill-check" size={16} strokeWidth={2.5} aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              className="investment-assistant-tool investment-assistant-circle"
              type="button"
              onClick={() => setScopeOpen(true)}
              aria-label="选择问答范围"
            >
              <Plus size={18} strokeWidth={2.5} />
            </button>

            <button
              className="investment-assistant-send"
              onPointerDown={(event) => {
                if (document.activeElement === inputRef.current) {
                  event.preventDefault();
                }
              }}
              onClick={() => handleSend()}
              disabled={!input.trim() || isStreaming}
              type="button"
              aria-label={isStreaming ? '投资助手回复中，暂不可发送' : '发送问题'}
              title={isStreaming ? '投资助手回复中，暂不可发送' : undefined}
            >
              {isStreaming ? <Loader2 className="spin" size={18} /> : <Send size={18} strokeWidth={2.5} />}
            </button>
          </div>

        </div>

      {recallSheetMessageId && createPortal(
        <div
          className="scope-sheet-overlay investment-assistant-recall-overlay"
          onClick={(e) => {
            e.stopPropagation();
            if (selectedArchiveReference) closeArchiveReference();
            else closeRecallSheet();
          }}
        >
          <div
            className="scope-sheet investment-assistant-recall-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="investment-assistant-sources-title"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="scope-sheet-header investment-assistant-recall-header">
              {(selectedRecallNoteId || selectedArchiveReference) && (
                <button
                  className="investment-assistant-recall-back"
                  onClick={selectedArchiveReference ? returnToRecallSheet : resetRecallDetail}
                  type="button"
                  aria-label="返回来源"
                >
                  <ChevronLeft size={20} strokeWidth={2.4} />
                </button>
              )}
              <h3 id="investment-assistant-sources-title" className="scope-sheet-title">
                {selectedArchiveReference ? '历史会话引用' : selectedRecallNoteId ? '笔记详情' : '来源'}
              </h3>
              <button
                className="scope-sheet-close"
                onClick={selectedArchiveReference ? closeArchiveReference : closeRecallSheet}
                type="button"
                aria-label="关闭"
              >
                <X size={16} strokeWidth={2.4} />
              </button>
            </header>

            <div
              ref={selectedArchiveReference ? archiveReferenceBodyRef : recallBodyRef}
              className={`investment-assistant-recall-body${selectedArchiveReference ? ' investment-assistant-archive-reference-body' : ''}`}
            >
              {selectedArchiveReference ? renderArchiveReferenceDetail() : !selectedRecallNoteId ? (
                <div className="investment-assistant-source-groups">
                  {recallCitations.length > 0 && (
                  <section className={`investment-assistant-source-group${recallNotesExpanded ? ' expanded' : ''}`}>
                    <button
                      className="investment-assistant-source-group-toggle"
                      onClick={() => setRecallNotesExpanded((expanded) => !expanded)}
                      type="button"
                      aria-expanded={recallNotesExpanded}
                    >
                      <span className="investment-assistant-source-group-title">笔记</span>
                      <span className="investment-assistant-source-group-count">{recallCitations.length}</span>
                      <ChevronRight className="investment-assistant-source-group-chevron" size={18} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                    {recallNotesExpanded && (
                      recallCitations.length > 0 ? (
                        <div className="investment-assistant-recall-list investment-assistant-source-group-list">
                          {recallCitations.map((citation, index) => {
                            const preview = buildNotePreview(
                              citation.chunks[0]?.content,
                              citation.preview,
                            ) || '暂无内容预览';
                            return (
                              <button
                                key={`${citation.noteId}-${citation.label}`}
                                className="investment-assistant-recall-item"
                                onClick={() => openRecallNote(citation.noteId, citation.chunks)}
                                type="button"
                              >
                                <div className="investment-assistant-recall-item-title">
                                  {index + 1}. {citation.title}
                                </div>
                                <div className="investment-assistant-recall-item-preview">
                                  {preview}
                                </div>
                                <div className="investment-assistant-recall-item-meta">
                                  <span className="investment-assistant-recall-item-kind">
                                    {citation.chunks.length > 0
                                      ? `有${citation.chunks.length}个片段相关`
                                      : '整篇笔记相关'}
                                  </span>
                                </div>
                                {citation.updatedAt && (
                                  <div className="investment-assistant-recall-item-updated-at">
                                    {formatUpdatedDateLabel(citation.updatedAt)}
                                  </div>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="investment-assistant-source-group-empty">暂无笔记</div>
                      )
                    )}
                  </section>
                  )}

                  {recallArchiveReferences.length > 0 && (
                  <section className={`investment-assistant-source-group${recallArchiveExpanded ? ' expanded' : ''}`}>
                    <button
                      className="investment-assistant-source-group-toggle"
                      onClick={() => setRecallArchiveExpanded((expanded) => !expanded)}
                      type="button"
                      aria-expanded={recallArchiveExpanded}
                    >
                      <span className="investment-assistant-source-group-title">历史会话</span>
                      <span className="investment-assistant-source-group-count">{recallArchiveReferences.length}</span>
                      <ChevronRight className="investment-assistant-source-group-chevron" size={18} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                    {recallArchiveExpanded && (
                      recallArchiveReferences.length > 0 ? (
                        <div className="investment-assistant-recall-list investment-assistant-source-group-list">
                          {recallArchiveReferences.map((reference, index) => (
                            <button
                              key={`${reference.topicId}-${reference.label}`}
                              className="investment-assistant-recall-item investment-assistant-chat-archive-item"
                              onClick={() => openArchiveReferenceFromSheet(reference)}
                              type="button"
                            >
                              <div className="investment-assistant-recall-item-title">
                                {index + 1}. {reference.topicTitle}
                              </div>
                              <div className="investment-assistant-recall-item-preview">
                                {reference.topicSummary || '暂无主题摘要'}
                              </div>
                              <div className="investment-assistant-chat-archive-item-time">
                                {formatArchiveReferenceRange(reference.startedAt, reference.endedAt)}
                              </div>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="investment-assistant-source-group-empty">暂无历史会话</div>
                      )
                    )}
                  </section>
                  )}
                </div>
              ) : (
                <div className="investment-assistant-recall-detail">
                  {selectedRecallLoading && (
                    <div className="investment-assistant-recall-state">
                      <Loader2 className="spin" size={18} />
                      <span>正在加载笔记...</span>
                    </div>
                  )}
                  {!selectedRecallLoading && selectedRecallError && (
                    <div className="investment-assistant-recall-state error">{selectedRecallError}</div>
                  )}
                  {!selectedRecallLoading && !selectedRecallError && selectedRecallNote && (
                    <>
                      <h4 className="investment-assistant-recall-detail-title">{selectedRecallNote.title}</h4>
                      <div className="investment-assistant-recall-detail-meta">
                        <span>{selectedRecallNote.sourceType === 'imported' ? '导入资料' : selectedRecallNote.noteType === 'voice' ? '语音笔记' : '文字笔记'}</span>
                        <span>{formatUpdatedDateLabel(selectedRecallNote.updatedAt)}</span>
                      </div>
                      {selectedRecallNote.tags.length > 0 && (
                        <div className="investment-assistant-recall-tags">
                          {selectedRecallNote.tags.map((tag) => <span key={tag}>{tag}</span>)}
                        </div>
                      )}
                      {selectedRecallNote.contentMarkdown || selectedRecallNote.summary ? (
                        <RecallNoteMarkdown note={selectedRecallNote} targetChunks={selectedRecallChunks} />
                      ) : (
                        <p className="investment-assistant-recall-empty">暂无正文</p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {citationGroup.length > 0 && !selectedRecallNoteId && createPortal(
        <div
          className="scope-sheet-overlay investment-assistant-recall-overlay"
          onClick={(event) => {
            event.stopPropagation();
            closeCitationReference();
          }}
        >
          <div
            className="scope-sheet investment-assistant-recall-sheet investment-assistant-archive-reference-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="investment-assistant-citation-group-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="scope-sheet-header investment-assistant-recall-header">
              <h3 id="investment-assistant-citation-group-title" className="scope-sheet-title">笔记</h3>
              <button
                className="scope-sheet-close"
                onClick={closeCitationReference}
                type="button"
                aria-label="关闭笔记"
              >
                <X size={16} strokeWidth={2.4} />
              </button>
            </header>

            <div className="investment-assistant-recall-body investment-assistant-archive-composition-body">
              <div className="investment-assistant-recall-list investment-assistant-archive-composition-list">
                {citationGroup.map((citation, index) => {
                  const preview = buildNotePreview(
                    citation.chunks[0]?.content,
                    citation.preview,
                  ) || '暂无内容预览';
                  return (
                    <button
                      key={citation.noteId}
                      className="investment-assistant-recall-item"
                      onClick={() => void openRecallNote(citation.noteId, citation.chunks)}
                      type="button"
                    >
                      <div className="investment-assistant-recall-item-title">
                        {index + 1}. {citation.title}
                      </div>
                      <div className="investment-assistant-recall-item-preview">{preview}</div>
                      <div className="investment-assistant-recall-item-meta">
                        <span className="investment-assistant-recall-item-kind">
                          {citation.chunks.length > 0
                            ? `有${citation.chunks.length}个片段相关`
                            : '整篇笔记相关'}
                        </span>
                      </div>
                      {citation.updatedAt && (
                        <div className="investment-assistant-recall-item-updated-at">
                          {formatUpdatedDateLabel(citation.updatedAt)}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {selectedRecallNoteId && !recallSheetMessageId && createPortal(
        <div
          className="scope-sheet-overlay investment-assistant-recall-overlay"
          onClick={(event) => {
            event.stopPropagation();
            closeCitationReference();
          }}
        >
          <div
            className="scope-sheet investment-assistant-recall-sheet investment-assistant-archive-reference-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="investment-assistant-citation-detail-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="scope-sheet-header investment-assistant-recall-header">
              {citationGroup.length > 0 && (
                <button
                  className="investment-assistant-recall-back"
                  onClick={returnToCitationGroup}
                  type="button"
                  aria-label="返回笔记"
                >
                  <ChevronLeft size={20} strokeWidth={2.4} />
                </button>
              )}
              <h3 id="investment-assistant-citation-detail-title" className="scope-sheet-title">笔记详情</h3>
              <button
                className="scope-sheet-close"
                onClick={closeCitationReference}
                type="button"
                aria-label="关闭笔记详情"
              >
                <X size={16} strokeWidth={2.4} />
              </button>
            </header>

            <div className="investment-assistant-recall-body">
              <div className="investment-assistant-recall-detail">
                {selectedRecallLoading && (
                  <div className="investment-assistant-recall-state">
                    <Loader2 className="spin" size={18} />
                    <span>正在加载笔记...</span>
                  </div>
                )}
                {!selectedRecallLoading && selectedRecallError && (
                  <div className="investment-assistant-recall-state error">{selectedRecallError}</div>
                )}
                {!selectedRecallLoading && !selectedRecallError && selectedRecallNote && (
                  <>
                    <h4 className="investment-assistant-recall-detail-title">{selectedRecallNote.title}</h4>
                    <div className="investment-assistant-recall-detail-meta">
                      <span>{selectedRecallNote.sourceType === 'imported' ? '导入资料' : selectedRecallNote.noteType === 'voice' ? '语音笔记' : '文字笔记'}</span>
                      <span>{formatUpdatedDateLabel(selectedRecallNote.updatedAt)}</span>
                    </div>
                    {selectedRecallNote.tags.length > 0 && (
                      <div className="investment-assistant-recall-tags">
                        {selectedRecallNote.tags.map((tag) => <span key={tag}>{tag}</span>)}
                      </div>
                    )}
                    {selectedRecallNote.contentMarkdown || selectedRecallNote.summary ? (
                      <RecallNoteMarkdown note={selectedRecallNote} targetChunks={selectedRecallChunks} />
                    ) : (
                      <p className="investment-assistant-recall-empty">暂无正文</p>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {archiveReferenceGroup.length > 0 && !selectedArchiveReference && createPortal(
        <div
          className="scope-sheet-overlay investment-assistant-recall-overlay investment-assistant-archive-reference-overlay"
          onClick={(event) => {
            event.stopPropagation();
            closeArchiveReference();
          }}
        >
          <div
            className="scope-sheet investment-assistant-recall-sheet investment-assistant-archive-reference-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="investment-assistant-archive-composition-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="scope-sheet-header investment-assistant-recall-header">
              <h3 id="investment-assistant-archive-composition-title" className="scope-sheet-title">历史会话</h3>
              <button
                className="scope-sheet-close"
                onClick={closeArchiveReference}
                type="button"
                aria-label="关闭历史会话"
              >
                <X size={16} strokeWidth={2.4} />
              </button>
            </header>

            <div className="investment-assistant-recall-body investment-assistant-archive-composition-body">
              <div className="investment-assistant-recall-list investment-assistant-archive-composition-list">
                {archiveReferenceGroup.map((reference, index) => (
                  <button
                    key={reference.sessionId}
                    className="investment-assistant-recall-item investment-assistant-chat-archive-item"
                    onClick={() => void openArchiveReference(reference)}
                    type="button"
                  >
                    <div className="investment-assistant-recall-item-title">
                      {index + 1}. {reference.sessionTitle}
                    </div>
                    <div className="investment-assistant-recall-item-preview">
                      引用主题：{reference.topicTitle}
                    </div>
                    <div className="investment-assistant-chat-archive-item-time">
                      {formatArchiveReferenceRange(reference.startedAt, reference.endedAt)}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {selectedArchiveReference && !recallSheetMessageId && createPortal(
        <div
          className="scope-sheet-overlay investment-assistant-recall-overlay investment-assistant-archive-reference-overlay"
          onClick={(event) => {
            event.stopPropagation();
            closeArchiveReference();
          }}
        >
          <div
            className="scope-sheet investment-assistant-recall-sheet investment-assistant-archive-reference-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="investment-assistant-archive-reference-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="scope-sheet-header investment-assistant-recall-header">
              {(recallSheetMessageId || archiveReferenceGroup.length > 0) && (
                <button
                  className="investment-assistant-recall-back"
                  onClick={returnToRecallSheet}
                  type="button"
                  aria-label={archiveReferenceGroup.length > 0 ? '返回历史会话' : '返回来源'}
                >
                  <ChevronLeft size={20} strokeWidth={2.4} />
                </button>
              )}
              <h3 id="investment-assistant-archive-reference-title" className="scope-sheet-title">历史会话引用</h3>
              <button
                className="scope-sheet-close"
                onClick={closeArchiveReference}
                type="button"
                aria-label="关闭历史会话引用"
              >
                <X size={16} strokeWidth={2.4} />
              </button>
            </header>

            <div ref={archiveReferenceBodyRef} className="investment-assistant-recall-body investment-assistant-archive-reference-body">
              {renderArchiveReferenceDetail()}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {savedNoteDialogId && createPortal(
        <div
          className="investment-assistant-save-success-overlay"
          role="presentation"
          onClick={() => setSavedNoteDialogId(null)}
        >
          <div
            className="investment-assistant-save-success-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="investment-assistant-save-success-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="investment-assistant-save-success-close"
              onClick={() => setSavedNoteDialogId(null)}
              type="button"
              aria-label="关闭保存成功提示"
            >
              <X size={24} strokeWidth={2.2} />
            </button>
            <div className="investment-assistant-save-success-icon" aria-hidden="true">
              <Check size={42} strokeWidth={2.6} />
            </div>
            <h3 id="investment-assistant-save-success-title">保存成功</h3>
            <p>已成功保存笔记，点击可查阅</p>
            <a
              className="investment-assistant-save-success-link"
              href={`${routes.noteDetail(savedNoteDialogId)}?from=assistant`}
              onClick={() => {
                if (!topicId) {
                  const snapshot = buildSnapshot();
                  setAssistantSnapshot(snapshot);
                  if (snapshot.sessionId) setResumeSessionId(snapshot.sessionId);
                  if (savedNoteReturnSurface === 'sheet') markReturnToChat();
                }
                setSavedNoteDialogId(null);
              }}
            >
              查阅笔记
            </a>
          </div>
        </div>,
        document.body,
      )}

      <ScopeSheet
        open={scopeOpen}
        selection={scopeSelection}
        onChange={updateScopeSelection}
        onClose={() => setScopeOpen(false)}
        topicId={topicId}
        topicTags={topicTags}
      />
    </>
  );
}


export function InvestmentAssistantSheet({
  open,
  fullscreen = false,
  onClose,
  onOpenTopic,
  embeddedSurface,
  embeddedSurfaceActive = false,
  onEmbeddedSurfaceClose,
  continuingFlow = false,
  initialInput = '',
  autoSendInitialInput = false,
  startNewSession = false,
  scopeStorageKey = INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY,
  resumeSessionId,
}: InvestmentAssistantSheetProps) {
  const viewportHeight = useMobileViewportHeight(open);
  usePageScrollLock(open);
  const navigate = useNavigate();
  const location = useLocation();
  const snapshotRef = useRef<InvestmentAssistantSnapshot | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const streamingHandoffRef = useRef(false);
  const fullPageHandoffPendingRef = useRef(false);
  const topicHandoffPendingRef = useRef(false);
  const initialSnapshotRef = useRef(getAssistantSnapshot<InvestmentAssistantSnapshot>());
  const persistedSnapshotRef = useRef(initialSnapshotRef.current);
  const [hasOpened, setHasOpened] = useState(open);
  const [externalSnapshot, setExternalSnapshot] = useState<InvestmentAssistantSnapshot | undefined>();
  const [inputFocused, setInputFocused] = useState(false);
  const [keyboardBackdropVisible, setKeyboardBackdropVisible] = useState(false);
  const keyboardBackdropTimerRef = useRef<number | null>(null);
  const inputFocusViewportHeightRef = useRef(viewportHeight);
  const normalSheetHeight = clampSheetHeight(viewportHeight, {
    ratio: 0.88,
    preferredMin: 420,
    hardMin: 320,
    topGap: 12,
  });
  const keyboardVisible = (inputFocused || embeddedSurfaceActive)
    && viewportHeight < inputFocusViewportHeightRef.current - 80;
  const sheetHeight = keyboardVisible ? viewportHeight : normalSheetHeight;

  useLayoutEffect(() => {
    if (!open || !embeddedSurfaceActive) return;
    inputFocusViewportHeightRef.current = Math.max(inputFocusViewportHeightRef.current, viewportHeight);
  }, [embeddedSurfaceActive, open, viewportHeight]);

  useEffect(() => {
    if (!open) {
      setInputFocused(false);
      setKeyboardBackdropVisible(false);
      if (keyboardBackdropTimerRef.current !== null) {
        window.clearTimeout(keyboardBackdropTimerRef.current);
        keyboardBackdropTimerRef.current = null;
      }
    }
  }, [open]);

  useEffect(() => {
    if (keyboardBackdropTimerRef.current !== null) {
      window.clearTimeout(keyboardBackdropTimerRef.current);
      keyboardBackdropTimerRef.current = null;
    }

    if (!open) return;

    if (keyboardVisible) {
      setKeyboardBackdropVisible(true);
      return;
    }

    if (keyboardBackdropVisible) {
      // Android's system back button and iOS's keyboard dismissal control can
      // restore the viewport without blurring the composer. Remove the
      // backdrop based on viewport recovery rather than focus state.
      keyboardBackdropTimerRef.current = window.setTimeout(() => {
        setKeyboardBackdropVisible(false);
        keyboardBackdropTimerRef.current = null;
      }, 800);
    }
  }, [inputFocused, keyboardBackdropVisible, keyboardVisible, open]);

  useLayoutEffect(() => {
    if (!open || hasOpened) return;
    initialSnapshotRef.current = getAssistantSnapshot<InvestmentAssistantSnapshot>();
    setHasOpened(true);
  }, [hasOpened, open]);

  useLayoutEffect(() => {
    if (!fullPageHandoffPendingRef.current || location.pathname !== routes.assistant) return;

    // Keep the half sheet covering its source page until the assistant route
    // has actually committed. BrowserRouter schedules location updates as a
    // transition, while closing the sheet is an urgent local update; closing
    // earlier can therefore expose the notes page for one frame. This layout
    // effect runs before paint, after the destination is active.
    fullPageHandoffPendingRef.current = false;
    onClose();
  }, [location.pathname, onClose]);

  useLayoutEffect(() => {
    const topicId = new URLSearchParams(location.search).get('topicId')?.trim();
    if (!topicHandoffPendingRef.current || location.pathname !== routes.notes || !topicId) return;

    // Keep the current half sheet in place until the topic destination has
    // committed, so the source page is never exposed during the transition.
    topicHandoffPendingRef.current = false;
    onClose();
  }, [location.pathname, location.search, onClose]);

  useEffect(() => {
    if (!open || startNewSession) return;
    const storedSnapshot = getAssistantSnapshot<InvestmentAssistantSnapshot>();
    const fullPageStreaming = isFullPageAssistantStreaming();
    const changedOutsideSheet = !areAssistantSnapshotsEqual(
      storedSnapshot,
      persistedSnapshotRef.current,
    );

    // The panel remains mounted while a normal half sheet is hidden, so its
    // in-memory state is newer than the snapshot written at close time. Apply
    // storage only when another surface (for example the full-page assistant)
    // has actually published a different snapshot.
    if (changedOutsideSheet || fullPageStreaming) {
      persistedSnapshotRef.current = storedSnapshot;
      setExternalSnapshot(storedSnapshot);
    } else {
      setExternalSnapshot(undefined);
    }

    if (!fullPageStreaming) return;
    return subscribeAssistantSnapshot((snapshot) => {
      const nextSnapshot = snapshot as InvestmentAssistantSnapshot;
      persistedSnapshotRef.current = nextSnapshot;
      setExternalSnapshot(nextSnapshot);
    });
  }, [open, startNewSession]);

  useEffect(() => () => {
    if (keyboardBackdropTimerRef.current !== null) {
      window.clearTimeout(keyboardBackdropTimerRef.current);
    }
  }, []);

  const persistSnapshot = (snapshot: InvestmentAssistantSnapshot) => {
    persistedSnapshotRef.current = snapshot;
    setAssistantSnapshot(snapshot);
  };

  const handleOpenFullPage = (isStreaming: boolean, snapshot: InvestmentAssistantSnapshot) => {
    if (fullPageHandoffPendingRef.current) return;

    const streaming = isStreaming || snapshot.sending || snapshot.messages.some((message) => message.streaming);
    snapshotRef.current = snapshot;
    if (snapshot?.sessionId) setResumeSessionId(snapshot.sessionId);
    writeScopeSelection(INVESTMENT_ASSISTANT_SCOPE_STORAGE_KEY, snapshot.scopeSelection);
    persistSnapshot(snapshot);
    streamingHandoffRef.current = streaming;
    setSheetAssistantStreamingHandoff(streaming);
    fullPageHandoffPendingRef.current = true;
    navigate(routes.assistant, {
      state: {
        investmentAssistantSnapshot: snapshot,
        investmentAssistantFromSheet: true,
      },
    });
  };

  const handleClose = (currentSnapshot?: InvestmentAssistantSnapshot) => {
    fullPageHandoffPendingRef.current = false;
    topicHandoffPendingRef.current = false;
    const snapshot = currentSnapshot ?? snapshotRef.current;
    if (!startNewSession && snapshot) {
      persistSnapshot(snapshot);
      if (snapshot.sessionId) setResumeSessionId(snapshot.sessionId);
    }
    setLastInvestmentAssistantModeGeneral();
    onClose();
  };

  return (
    <div
      className={`investment-assistant-overlay${keyboardBackdropVisible ? ' has-keyboard-backdrop' : ''}`}
      hidden={!open}
      aria-hidden={!open}
      style={{ display: open ? undefined : 'none' }}
      onClick={() => {
        if (embeddedSurfaceActive && onEmbeddedSurfaceClose) {
          onEmbeddedSurfaceClose();
          return;
        }
        handleClose();
      }}
    >
      <div
        className={`investment-assistant-sheet${embeddedSurfaceActive ? ' supports-fullscreen-transition' : ''}${fullscreen ? ' is-fullscreen' : ''}${keyboardVisible ? ' is-keyboard-open' : ''}${continuingFlow ? ' is-flow-transition' : ''}`}
        style={{
          bottom: 0,
          // While the keyboard is active, keep the sheet and its overlay on the
          // exact same CSS viewport value. A numeric React height lands one
          // frame later during dismissal and briefly exposes the dark overlay.
          height: fullscreen || keyboardVisible ? 'var(--app-viewport-height)' : sheetHeight,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="investment-assistant-sheet-surface"
          hidden={embeddedSurfaceActive}
          aria-hidden={embeddedSurfaceActive}
        >
          {hasOpened && (
            <InvestmentAssistantPanel
              active={open && !embeddedSurfaceActive}
              initialInput={initialInput}
              autoSendInitialInput={autoSendInitialInput}
              startNewSession={startNewSession}
              resumeSessionId={startNewSession ? undefined : resumeSessionId}
              scopeStorageKey={scopeStorageKey}
              initialSnapshot={startNewSession ? undefined : snapshotRef.current ?? initialSnapshotRef.current}
              externalSnapshot={startNewSession ? undefined : externalSnapshot}
              onInputFocusChange={(focused, focusViewportHeight) => {
                if (focused && focusViewportHeight !== undefined) {
                  inputFocusViewportHeightRef.current = focusViewportHeight;
                }
                setInputFocused(focused);
              }}
              onSnapshotChange={(snapshot) => {
              const previousSessionId = snapshotRef.current?.sessionId;
              const previousWasStreaming = Boolean(
                snapshotRef.current?.sending
                || snapshotRef.current?.messages.some((message) => message.streaming),
              );
              snapshotRef.current = snapshot;
              let snapshotPersisted = false;
              if (
                !startNewSession
                && snapshot.sessionId
                && snapshot.sessionId !== previousSessionId
              ) {
                // Session creation may finish after the half sheet was closed.
                // Persist that id immediately so a later remount cannot fall
                // back to the older id-less snapshot.
                setResumeSessionId(snapshot.sessionId);
                persistSnapshot(snapshot);
                snapshotPersisted = true;
              }
              const snapshotIsStreaming = Boolean(
                snapshot.sending || snapshot.messages.some((message) => message.streaming),
              );
              if (
                !startNewSession
                && !openRef.current
                && previousWasStreaming
                && !snapshotIsStreaming
                && !snapshotPersisted
              ) {
                // A normally closed half sheet stays mounted and keeps the
                // answer running. Persist only the terminal transition so a
                // later remount cannot restore the stale in-flight snapshot.
                persistSnapshot(snapshot);
                snapshotPersisted = true;
              }
              if (streamingHandoffRef.current && isSheetAssistantStreamingHandoff()) {
                if (!snapshotPersisted) persistSnapshot(snapshot);
                if (!snapshot.sending && !snapshot.messages.some((message) => message.streaming)) {
                  streamingHandoffRef.current = false;
                  setSheetAssistantStreamingHandoff(false);
                }
              }
              }}
              onOpenTopic={(topicId, snapshot, topic) => {
              persistSnapshot(snapshot);
              if (snapshot.sessionId) setResumeSessionId(snapshot.sessionId);
              if (onOpenTopic) {
                onOpenTopic(topicId, topic);
                return;
              }
              if (topicHandoffPendingRef.current) return;
              topicHandoffPendingRef.current = true;
              navigate(routes.topicAssistant(topicId), {
                state: {
                  researchAssistantReturn: {
                    surface: 'sheet',
                    path: `${location.pathname}${location.search}`,
                  },
                },
              });
              }}
              onOpenTopicNotes={(topicId, snapshot) => {
              persistSnapshot(snapshot);
              if (snapshot.sessionId) setResumeSessionId(snapshot.sessionId);
              if (topicHandoffPendingRef.current) return;
              topicHandoffPendingRef.current = true;
              navigate(routes.topicNotes(topicId));
              }}
              header={({ isStreaming, snapshot }) => (
              <header className="investment-assistant-header">
                <div className="investment-assistant-profile">
                  <img className="investment-assistant-avatar" src={investmentAssistantAvatar} alt="投资助手头像" />
                  <div className="investment-assistant-titles">
                    <span className="investment-assistant-name">投资助手</span>
                    <span className="investment-assistant-subtitle">投资笔记 · 智能问答</span>
                  </div>
                </div>
                <div className="investment-assistant-actions">
                  <button
                    className="investment-assistant-icon-button"
                    aria-label="打开完整助手页面"
                    onClick={() => handleOpenFullPage(isStreaming, snapshot)}
                    type="button"
                  >
                    <Maximize2 size={20} strokeWidth={2.5} />
                  </button>
                  <button className="investment-assistant-icon-button" onClick={() => handleClose(snapshot)} aria-label="关闭" type="button">
                    <X size={22} strokeWidth={2.5} />
                  </button>
                </div>
              </header>
              )}
            />
          )}
        </div>
        {embeddedSurface && (
          <div
            className="investment-assistant-sheet-surface investment-assistant-sheet-embedded-surface"
            hidden={!embeddedSurfaceActive}
            aria-hidden={!embeddedSurfaceActive}
          >
            {embeddedSurface}
          </div>
        )}
      </div>
    </div>
  );
}

function RecallNoteMarkdown({ note, targetChunks }: { note: Note; targetChunks: ChatCitationChunk[] }) {
  const source = note.contentMarkdown || note.summary;
  const chunks = note.chunks ?? [];
  const targets = targetChunks.flatMap((targetChunk) => {
    const target = findNoteChunk(chunks, targetChunk);
    return target ? [target] : [];
  });
  const parts = splitMarkdownByChunks(source, chunks);

  if (targets.length === 0) {
    return <Markdown source={source} />;
  }

  return (
    <>
      {parts.map((part, index) => {
        const highlighted = targets.some((target) => isSameChunk(part, target));
        return (
          <div
            key={`${part.anchorId ?? 'part'}-${index}`}
            className={highlighted ? 'note-chunk-block chunk-highlight' : part.anchorId ? 'note-chunk-block' : undefined}
            data-chunk-anchor={part.anchorId}
            data-chunk-index={part.chunkIndex}
          >
            <Markdown source={part.content} />
          </div>
        );
      })}
    </>
  );
}

function isArchiveTopicMessage(
  messages: ChatMessage[],
  index: number,
  roundIds: string[],
): boolean {
  const roundIdSet = new Set(roundIds);
  const message = messages[index];
  if (roundIdSet.has(message.id)) return true;
  if (message.role !== 'assistant') return false;

  for (let previousIndex = index - 1; previousIndex >= 0; previousIndex -= 1) {
    const previous = messages[previousIndex];
    if (previous.role === 'user') return roundIdSet.has(previous.id);
  }
  return false;
}

function scrollElementInsideContainer(
  container: HTMLElement | null,
  target: HTMLElement | null,
): void {
  if (!container || !target || !container.contains(target)) return;

  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const targetTop = container.scrollTop + targetRect.top - containerRect.top;
  const top = Math.max(0, targetTop - (container.clientHeight - targetRect.height) / 2);

  if (typeof container.scrollTo === 'function') {
    container.scrollTo({ top, behavior: 'smooth' });
    return;
  }
  container.scrollTop = top;
}

function composeArchiveReferencesBySession(references: ChatArchiveReference[]): ChatArchiveReference[] {
  const composed = new Map<string, ChatArchiveReference>();

  for (const reference of references) {
    const existing = composed.get(reference.sessionId);
    if (!existing) {
      composed.set(reference.sessionId, {
        ...reference,
        roundIds: [...new Set(reference.roundIds)],
      });
      continue;
    }

    const topicTitles = [...new Set([existing.topicTitle, reference.topicTitle].filter(Boolean))];
    const topicSummaries = [...new Set([existing.topicSummary, reference.topicSummary].filter(Boolean))];
    composed.set(reference.sessionId, {
      ...existing,
      topicTitle: topicTitles.join('、'),
      topicSummary: topicSummaries.join('\n'),
      roundIds: [...new Set([...existing.roundIds, ...reference.roundIds])],
      startedAt: earlierArchiveTime(existing.startedAt, reference.startedAt),
      endedAt: laterArchiveTime(existing.endedAt, reference.endedAt),
    });
  }

  return [...composed.values()];
}

function earlierArchiveTime(first: string, second: string): string {
  const firstTime = new Date(first).getTime();
  const secondTime = new Date(second).getTime();
  if (Number.isNaN(firstTime)) return second;
  if (Number.isNaN(secondTime)) return first;
  return firstTime <= secondTime ? first : second;
}

function laterArchiveTime(first: string, second: string): string {
  const firstTime = new Date(first).getTime();
  const secondTime = new Date(second).getTime();
  if (Number.isNaN(firstTime)) return second;
  if (Number.isNaN(secondTime)) return first;
  return firstTime >= secondTime ? first : second;
}

function formatArchiveReferenceRange(startedAt: string, endedAt: string): string {
  const formatter = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const start = new Date(startedAt);
  const end = new Date(endedAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '';
  return `${formatter.format(start)} - ${formatter.format(end)}`;
}
