declare const __API_BASE_URL__: string;

export type RunStatus = 'pending' | 'running' | 'cancelled' | 'completed' | 'failed';
export type QualityStatus = 'passed' | 'warning' | 'failed';

export interface EvaluationCase {
  id: string;
  question: string;
  groundTruth: string;
  expectedKeywords: string[];
  expectedNoteTitles: string[];
  mustMention: string[];
  shouldNotMention: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export type EvaluationCaseInput = Omit<EvaluationCase, 'createdAt' | 'updatedAt'>;

export interface MetricScore {
  metric: string;
  score: number;
  reason: string;
  details?: Record<string, unknown>;
}

export interface EvaluationResult {
  id: string;
  runId: string;
  caseId: string;
  question: string;
  answer: string;
  contexts: Array<{ id?: string; text?: string; metadata?: Record<string, unknown> }>;
  citations: Array<{ noteId?: string; title?: string; chunks?: Array<{ label?: string; content?: string }> }>;
  scores: Record<string, MetricScore>;
  aggregateScore: number | null;
  executionStatus: 'completed' | 'failed';
  qualityStatus: QualityStatus;
  error: string | null;
  latencyMs: number | null;
  createdAt: string;
}

export type EvaluationCaseExecutionResult = Pick<EvaluationResult,
  'id' | 'caseId' | 'question' | 'answer' | 'contexts' | 'citations' | 'scores' | 'aggregateScore' |
  'executionStatus' | 'qualityStatus' | 'error' | 'latencyMs' | 'createdAt'
>;

export interface RunSummary {
  totalCases?: number;
  completedCases?: number;
  failedCases?: number;
  passedCases?: number;
  warningCases?: number;
  qualityFailedCases?: number;
  averageScore?: number | null;
  metricAverages?: Record<string, number>;
  latencyP50Ms?: number | null;
  latencyP95Ms?: number | null;
}

export interface EvaluationRun {
  id: string;
  name: string;
  status: RunStatus;
  config: {
    metrics?: string[];
    skillId?: string;
    deepThink?: boolean;
    snapshot?: Record<string, unknown>;
    [key: string]: unknown;
  };
  summary: RunSummary;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  results?: EvaluationResult[];
}

export interface Skill {
  id: string;
  name: string;
  description: string;
}

export interface RunComparison {
  baseRun: EvaluationRun;
  candidateRun: EvaluationRun;
  aggregateDelta: number | null;
  improvedCases: number;
  regressedCases: number;
  cases: Array<{
    caseId: string;
    question: string;
    baseScore: number | null;
    candidateScore: number | null;
    delta: number | null;
    baseStatus: QualityStatus | null;
    candidateStatus: QualityStatus;
  }>;
}

const API_BASE = __API_BASE_URL__;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '请求失败');
    throw new Error(text || `请求失败：${response.status}`);
  }
  return response.json() as Promise<T>;
}

export async function listCases(): Promise<EvaluationCase[]> {
  const response = await request<{ items: unknown[] }>('/evaluation-ops/cases');
  return response.items.map(normalizeEvaluationCase);
}

export function createCase(input: EvaluationCaseInput): Promise<EvaluationCase> {
  return request('/evaluation-ops/cases', { method: 'POST', body: JSON.stringify(input) });
}

export function updateCase(id: string, input: EvaluationCaseInput): Promise<EvaluationCase> {
  return request(`/evaluation-ops/cases/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) });
}

export function deleteCase(id: string): Promise<{ success: boolean }> {
  return request(`/evaluation-ops/cases/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function executeCase(id: string): Promise<EvaluationCaseExecutionResult> {
  return request(`/evaluation-ops/cases/${encodeURIComponent(id)}/execute`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function listCaseExecutions(id: string): Promise<EvaluationCaseExecutionResult[]> {
  return (await request<{ items: EvaluationCaseExecutionResult[] }>(
    `/evaluation-ops/cases/${encodeURIComponent(id)}/executions`,
  )).items;
}

export async function listRuns(): Promise<EvaluationRun[]> {
  return (await request<{ items: EvaluationRun[] }>('/evaluation-ops/runs')).items;
}

export function getRun(id: string): Promise<EvaluationRun> {
  return request(`/evaluation-ops/runs/${encodeURIComponent(id)}`);
}

export function createRun(input: {
  name: string;
  caseIds: string[];
  metrics: string[];
  skillId?: string;
  deepThink?: boolean;
}): Promise<EvaluationRun> {
  return request('/evaluation-ops/runs', { method: 'POST', body: JSON.stringify(input) });
}

export function cancelRun(id: string): Promise<{ success: boolean }> {
  return request(`/evaluation-ops/runs/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
}

export function deleteRun(id: string): Promise<{ success: boolean; deletedResults: number }> {
  return request(`/evaluation-ops/runs/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function listSkills(): Promise<Skill[]> {
  return (await request<{ items: Skill[] }>('/skills')).items;
}

export function compareRuns(baseRunId: string, candidateRunId: string): Promise<RunComparison> {
  const query = new URLSearchParams({ baseRunId, candidateRunId });
  return request(`/evaluation-ops/compare?${query.toString()}`);
}

function normalizeEvaluationCase(value: unknown): EvaluationCase {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    id: String(item.id ?? ''),
    question: String(item.question ?? ''),
    groundTruth: String(item.groundTruth ?? ''),
    expectedKeywords: stringArray(item.expectedKeywords),
    expectedNoteTitles: stringArray(item.expectedNoteTitles),
    mustMention: stringArray(item.mustMention),
    shouldNotMention: stringArray(item.shouldNotMention),
    tags: stringArray(item.tags),
    createdAt: String(item.createdAt ?? ''),
    updatedAt: String(item.updatedAt ?? ''),
  };
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String).map((item) => item.trim()).filter(Boolean) : [];
}
