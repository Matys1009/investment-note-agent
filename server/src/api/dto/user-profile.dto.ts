import {
  MemoryAuditOperationType,
  MemoryCategory,
  MemoryItemRecord,
  MemoryOperationPage,
  MemoryOperationRecord,
  MemoryOrigin,
} from '../../store/memory.store';
import { UserProfileView } from '../../services/memory.service';

export interface CreateMemoryItemDto {
  category: MemoryCategory;
  content: string;
  expectedVersion?: number;
}

export interface UpdateMemoryItemDto extends CreateMemoryItemDto {}

export type MemoryItemMutationDto =
  | {
      operation: 'add';
      category: MemoryCategory;
      content: string;
      memoryId?: never;
    }
  | {
      operation: 'update';
      memoryId: string;
      category: MemoryCategory;
      content: string;
    }
  | {
      operation: 'delete';
      memoryId: string;
    };

export interface ApplyMemoryItemMutationsDto extends MemoryExpectedVersionDto {
  operations: MemoryItemMutationDto[];
}

export interface MemoryExpectedVersionDto {
  expectedVersion?: number;
}

export interface SetUserProfileEnabledDto extends MemoryExpectedVersionDto {
  enabled: boolean;
}

export interface MemoryItemResponseDto {
  memoryId: string;
  category: MemoryCategory;
  content: string;
  origin: MemoryOrigin;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfileResponseDto {
  enabled: boolean;
  version: number;
  items: MemoryItemResponseDto[];
}

export interface MemoryOperationResponseDto {
  operationId: string;
  memoryId: string | null;
  operation: MemoryAuditOperationType;
  origin: MemoryOrigin;
  category: MemoryCategory | null;
  content: string | null;
  previousCategory: MemoryCategory | null;
  previousContent: string | null;
  queryId: string | null;
  sessionId: string | null;
  triggerQuery: string | null;
  sessionTitle: string | null;
  taskId: string | null;
  evidence: unknown;
  profileVersion: number;
  createdAt: string;
}

export interface MemoryOperationsResponseDto {
  total: number;
  items: MemoryOperationResponseDto[];
}

export function toMemoryItemResponseDto(item: MemoryItemRecord): MemoryItemResponseDto {
  return {
    memoryId: item.id,
    category: item.category,
    content: item.content,
    origin: item.origin,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  };
}

export function toUserProfileResponseDto(profile: UserProfileView): UserProfileResponseDto {
  return {
    enabled: profile.enabled,
    version: profile.version,
    items: profile.items.map(toMemoryItemResponseDto),
  };
}

export function toMemoryOperationsResponseDto(page: MemoryOperationPage): MemoryOperationsResponseDto {
  return {
    total: page.total,
    items: page.items.map(toMemoryOperationResponseDto),
  };
}

function toMemoryOperationResponseDto(operation: MemoryOperationRecord): MemoryOperationResponseDto {
  return {
    operationId: operation.id,
    memoryId: operation.memory_id,
    operation: operation.operation,
    origin: operation.origin,
    category: operation.category,
    content: operation.content,
    previousCategory: operation.previous_category,
    previousContent: operation.previous_content,
    queryId: operation.query_id,
    sessionId: operation.session_id,
    triggerQuery: operation.trigger_query,
    sessionTitle: operation.session_title,
    taskId: operation.task_id,
    evidence: parseEvidence(operation.evidence_json),
    profileVersion: operation.profile_version,
    createdAt: operation.created_at,
  };
}

function parseEvidence(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}
