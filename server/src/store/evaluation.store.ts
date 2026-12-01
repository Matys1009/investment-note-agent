import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { nowLocalIsoString } from '../common/time';
import { getDatabase } from './database';

export interface EvaluationCaseRecord {
  id: string;
  question: string;
  ground_truth: string;
  expected_keywords_json: string;
  expected_note_ids_json: string;
  expected_note_titles_json: string;
  must_mention_json: string;
  should_not_mention_json: string;
  tags_json: string;
  created_at: string;
  updated_at: string;
}

export interface EvaluationCaseInput {
  id?: string;
  question: string;
  groundTruth?: string;
  expectedKeywords?: string[];
  expectedNoteTitles?: string[];
  mustMention?: string[];
  shouldNotMention?: string[];
  tags?: string[];
}

export type EvaluationRunStatus = 'pending' | 'running' | 'cancelled' | 'completed' | 'failed';

export interface EvaluationRunRecord {
  id: string;
  name: string;
  status: EvaluationRunStatus;
  config_json: string;
  summary_json: string;
  error: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface EvaluationResultRecord {
  id: string;
  run_id: string;
  case_id: string;
  question: string;
  answer: string;
  contexts_json: string;
  citations_json: string;
  scores_json: string;
  aggregate_score: number | null;
  execution_status: 'completed' | 'failed';
  quality_status: 'passed' | 'warning' | 'failed';
  error: string | null;
  latency_ms: number | null;
  created_at: string;
}

export interface EvaluationCaseExecutionRecord {
  id: string;
  case_id: string;
  question: string;
  answer: string;
  contexts_json: string;
  citations_json: string;
  scores_json: string;
  aggregate_score: number | null;
  execution_status: 'completed' | 'failed';
  quality_status: 'passed' | 'warning' | 'failed';
  error: string | null;
  latency_ms: number | null;
  created_at: string;
}

export interface CreateEvaluationResultInput {
  runId: string;
  caseId: string;
  question: string;
  answer: string;
  contexts: unknown[];
  citations: unknown[];
  scores: Record<string, unknown>;
  aggregateScore: number | null;
  executionStatus: 'completed' | 'failed';
  qualityStatus: 'passed' | 'warning' | 'failed';
  error?: string | null;
  latencyMs?: number | null;
}

export type CreateEvaluationCaseExecutionInput = Omit<CreateEvaluationResultInput, 'runId'>;

export interface DeleteEvaluationRunResult {
  deleted: boolean;
  deletedResults: number;
}

@Injectable()
export class EvaluationStore {
  private db() {
    return getDatabase();
  }

  listCases(): EvaluationCaseRecord[] {
    return this.db().prepare<unknown[], EvaluationCaseRecord>(`
      SELECT * FROM evaluation_cases ORDER BY updated_at DESC
    `).all();
  }

  getCase(id: string): EvaluationCaseRecord | undefined {
    return this.db().prepare<[string], EvaluationCaseRecord>(`
      SELECT * FROM evaluation_cases WHERE id = ?
    `).get(id);
  }

  createCase(input: EvaluationCaseInput): EvaluationCaseRecord {
    const now = nowLocalIsoString();
    const record = this.caseRecord(input, input.id?.trim() || randomUUID(), now, now);
    this.db().prepare(`
      INSERT INTO evaluation_cases (
        id, question, ground_truth, expected_keywords_json, expected_note_ids_json, expected_note_titles_json,
        must_mention_json, should_not_mention_json, tags_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.question,
      record.ground_truth,
      record.expected_keywords_json,
      record.expected_note_ids_json,
      record.expected_note_titles_json,
      record.must_mention_json,
      record.should_not_mention_json,
      record.tags_json,
      record.created_at,
      record.updated_at,
    );
    return record;
  }

  updateCase(id: string, input: EvaluationCaseInput): EvaluationCaseRecord | undefined {
    const existing = this.getCase(id);
    if (!existing) return undefined;
    const record = this.caseRecord(input, id, existing.created_at, nowLocalIsoString());
    this.db().prepare(`
      UPDATE evaluation_cases SET
        question = ?, ground_truth = ?, expected_keywords_json = ?, expected_note_ids_json = '[]', expected_note_titles_json = ?,
        must_mention_json = ?, should_not_mention_json = ?, tags_json = ?, updated_at = ?
      WHERE id = ?
    `).run(
      record.question,
      record.ground_truth,
      record.expected_keywords_json,
      record.expected_note_titles_json,
      record.must_mention_json,
      record.should_not_mention_json,
      record.tags_json,
      record.updated_at,
      id,
    );
    return record;
  }

  deleteCase(id: string): boolean {
    return this.db().transaction((caseId: string) => {
      this.db().prepare(`DELETE FROM evaluation_case_executions WHERE case_id = ?`).run(caseId);
      return this.db().prepare(`DELETE FROM evaluation_cases WHERE id = ?`).run(caseId).changes > 0;
    })(id);
  }

  createCaseExecution(input: CreateEvaluationCaseExecutionInput): EvaluationCaseExecutionRecord {
    return this.db().transaction((execution: CreateEvaluationCaseExecutionInput) => {
      const record: EvaluationCaseExecutionRecord = {
        id: randomUUID(),
        case_id: execution.caseId,
        question: execution.question,
        answer: execution.answer,
        contexts_json: JSON.stringify(execution.contexts),
        citations_json: JSON.stringify(execution.citations),
        scores_json: JSON.stringify(execution.scores),
        aggregate_score: execution.aggregateScore,
        execution_status: execution.executionStatus,
        quality_status: execution.qualityStatus,
        error: execution.error ?? null,
        latency_ms: execution.latencyMs ?? null,
        created_at: nowLocalIsoString(),
      };
      this.db().prepare(`
        INSERT INTO evaluation_case_executions (
          id, case_id, question, answer, contexts_json, citations_json, scores_json,
          aggregate_score, execution_status, quality_status, error, latency_ms, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        record.id, record.case_id, record.question, record.answer, record.contexts_json,
        record.citations_json, record.scores_json, record.aggregate_score,
        record.execution_status, record.quality_status, record.error, record.latency_ms, record.created_at,
      );
      this.db().prepare(`
        DELETE FROM evaluation_case_executions
        WHERE case_id = ? AND id NOT IN (
          SELECT id FROM evaluation_case_executions
          WHERE case_id = ?
          ORDER BY created_at DESC, rowid DESC
          LIMIT 5
        )
      `).run(execution.caseId, execution.caseId);
      return record;
    })(input);
  }

  listCaseExecutions(caseId: string, limit = 5): EvaluationCaseExecutionRecord[] {
    return this.db().prepare<[string, number], EvaluationCaseExecutionRecord>(`
      SELECT * FROM evaluation_case_executions
      WHERE case_id = ?
      ORDER BY created_at DESC, rowid DESC
      LIMIT ?
    `).all(caseId, limit);
  }

  createRun(name: string, config: unknown): EvaluationRunRecord {
    const record: EvaluationRunRecord = {
      id: randomUUID(),
      name,
      status: 'pending',
      config_json: JSON.stringify(config),
      summary_json: '{}',
      error: null,
      created_at: nowLocalIsoString(),
      completed_at: null,
    };
    this.db().prepare(`
      INSERT INTO evaluation_runs (id, name, status, config_json, summary_json, error, created_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id, record.name, record.status, record.config_json, record.summary_json,
      record.error, record.created_at, record.completed_at,
    );
    return record;
  }

  updateRun(
    id: string,
    input: { status: EvaluationRunStatus; summary?: unknown; error?: string | null; completed?: boolean },
  ): void {
    this.db().prepare(`
      UPDATE evaluation_runs
      SET status = ?, summary_json = COALESCE(?, summary_json), error = ?, completed_at = ?
      WHERE id = ?
    `).run(
      input.status,
      input.summary === undefined ? null : JSON.stringify(input.summary),
      input.error ?? null,
      input.completed ? nowLocalIsoString() : null,
      id,
    );
  }

  listRuns(limit = 50): EvaluationRunRecord[] {
    return this.db().prepare<[number], EvaluationRunRecord>(`
      SELECT * FROM evaluation_runs ORDER BY created_at DESC LIMIT ?
    `).all(limit);
  }

  getRun(id: string): EvaluationRunRecord | undefined {
    return this.db().prepare<[string], EvaluationRunRecord>(`
      SELECT * FROM evaluation_runs WHERE id = ?
    `).get(id);
  }

  deleteRun(id: string): DeleteEvaluationRunResult {
    return this.db().transaction((runId: string) => {
      const deletedResults = this.db().prepare(`
        DELETE FROM evaluation_results WHERE run_id = ?
      `).run(runId).changes;
      const deleted = this.db().prepare(`
        DELETE FROM evaluation_runs WHERE id = ?
      `).run(runId).changes > 0;
      return { deleted, deletedResults };
    })(id);
  }

  createResult(input: CreateEvaluationResultInput): EvaluationResultRecord {
    const record: EvaluationResultRecord = {
      id: randomUUID(),
      run_id: input.runId,
      case_id: input.caseId,
      question: input.question,
      answer: input.answer,
      contexts_json: JSON.stringify(input.contexts),
      citations_json: JSON.stringify(input.citations),
      scores_json: JSON.stringify(input.scores),
      aggregate_score: input.aggregateScore,
      execution_status: input.executionStatus,
      quality_status: input.qualityStatus,
      error: input.error ?? null,
      latency_ms: input.latencyMs ?? null,
      created_at: nowLocalIsoString(),
    };
    this.db().prepare(`
      INSERT INTO evaluation_results (
        id, run_id, case_id, question, answer, contexts_json, citations_json, scores_json,
        aggregate_score, execution_status, quality_status, error, latency_ms, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id, record.run_id, record.case_id, record.question, record.answer,
      record.contexts_json, record.citations_json, record.scores_json, record.aggregate_score,
      record.execution_status, record.quality_status, record.error, record.latency_ms, record.created_at,
    );
    return record;
  }

  listResults(runId: string): EvaluationResultRecord[] {
    return this.db().prepare<[string], EvaluationResultRecord>(`
      SELECT * FROM evaluation_results WHERE run_id = ? ORDER BY created_at ASC
    `).all(runId);
  }

  private caseRecord(
    input: EvaluationCaseInput,
    id: string,
    createdAt: string,
    updatedAt: string,
  ): EvaluationCaseRecord {
    return {
      id,
      question: input.question.trim(),
      ground_truth: input.groundTruth?.trim() ?? '',
      expected_keywords_json: JSON.stringify(normalizeStrings(input.expectedKeywords)),
      expected_note_ids_json: '[]',
      expected_note_titles_json: JSON.stringify(normalizeStrings(input.expectedNoteTitles)),
      must_mention_json: JSON.stringify(normalizeStrings(input.mustMention)),
      should_not_mention_json: JSON.stringify(normalizeStrings(input.shouldNotMention)),
      tags_json: JSON.stringify(normalizeStrings(input.tags)),
      created_at: createdAt,
      updated_at: updatedAt,
    };
  }
}

function normalizeStrings(values: string[] | undefined): string[] {
  if (!Array.isArray(values)) return [];
  return Array.from(new Set(values.map((value) => String(value).trim()).filter(Boolean)));
}
