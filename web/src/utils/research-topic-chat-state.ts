const RESEARCH_TOPIC_CHAT_STATE_PREFIX = 'researchTopicChatState:';
const RESEARCH_TOPIC_ASSISTANT_SNAPSHOT_PREFIX = 'researchTopicAssistantSnapshot:';
const LAST_RESEARCH_TOPIC_ID_KEY = 'lastResearchTopicAssistantTopicId';
const LAST_INVESTMENT_ASSISTANT_MODE_KEY = 'investmentAssistantLastAssistantMode';

export type InvestmentAssistantResumeMode =
  | { mode: 'general' }
  | { mode: 'topic'; topicId: string };

interface StoredResearchTopicChatState {
  sessionId: string | null;
}

export interface ResearchTopicChatState {
  restored: boolean;
  sessionId?: string;
}

function storageKey(topicId: string): string {
  return `${RESEARCH_TOPIC_CHAT_STATE_PREFIX}${topicId}`;
}

export function getResearchTopicChatState(topicId: string): ResearchTopicChatState {
  try {
    const stored = sessionStorage.getItem(storageKey(topicId));
    if (stored === null) return { restored: false };

    const parsed = JSON.parse(stored) as StoredResearchTopicChatState;
    return {
      restored: true,
      sessionId: typeof parsed.sessionId === 'string' && parsed.sessionId
        ? parsed.sessionId
        : undefined,
    };
  } catch {
    return { restored: false };
  }
}

export function setResearchTopicChatState(topicId: string, sessionId?: string): void {
  try {
    sessionStorage.setItem(storageKey(topicId), JSON.stringify({
      sessionId: sessionId?.trim() || null,
    } satisfies StoredResearchTopicChatState));
  } catch {
    // Storage is only a resume aid; chat remains usable when it is unavailable.
  }
}

export function getLastResearchTopicId(): string | undefined {
  try {
    return sessionStorage.getItem(LAST_RESEARCH_TOPIC_ID_KEY)?.trim() || undefined;
  } catch {
    return undefined;
  }
}

export function setLastResearchTopicId(topicId: string): void {
  try {
    sessionStorage.setItem(LAST_RESEARCH_TOPIC_ID_KEY, topicId);
  } catch {
    // The selected topic is a resume aid only.
  }
}

export function clearLastResearchTopicId(): void {
  try {
    sessionStorage.removeItem(LAST_RESEARCH_TOPIC_ID_KEY);
    const assistantMode = getLastInvestmentAssistantMode();
    if (assistantMode?.mode === 'topic') {
      sessionStorage.removeItem(LAST_INVESTMENT_ASSISTANT_MODE_KEY);
    }
  } catch {
    // Ignore unavailable storage.
  }
}

export function getLastInvestmentAssistantMode(): InvestmentAssistantResumeMode | undefined {
  try {
    const stored = sessionStorage.getItem(LAST_INVESTMENT_ASSISTANT_MODE_KEY);
    if (!stored) return undefined;
    const parsed = JSON.parse(stored) as Partial<InvestmentAssistantResumeMode>;
    if (parsed.mode === 'general') return { mode: 'general' };
    if (parsed.mode === 'topic' && typeof parsed.topicId === 'string' && parsed.topicId.trim()) {
      return { mode: 'topic', topicId: parsed.topicId.trim() };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function setLastInvestmentAssistantModeGeneral(): void {
  try {
    sessionStorage.setItem(LAST_INVESTMENT_ASSISTANT_MODE_KEY, JSON.stringify({ mode: 'general' }));
  } catch {
    // The last assistant mode is a resume aid only.
  }
}

export function setLastInvestmentAssistantModeTopic(topicId: string): void {
  const normalizedTopicId = topicId.trim();
  if (!normalizedTopicId) return;
  try {
    sessionStorage.setItem(LAST_INVESTMENT_ASSISTANT_MODE_KEY, JSON.stringify({
      mode: 'topic',
      topicId: normalizedTopicId,
    }));
  } catch {
    // The last assistant mode is a resume aid only.
  }
}

export function getResearchTopicAssistantSnapshot<T>(topicId: string): T | undefined {
  try {
    const stored = sessionStorage.getItem(`${RESEARCH_TOPIC_ASSISTANT_SNAPSHOT_PREFIX}${topicId}`);
    return stored ? JSON.parse(stored) as T : undefined;
  } catch {
    return undefined;
  }
}

export function setResearchTopicAssistantSnapshot<T>(topicId: string, snapshot: T): void {
  try {
    sessionStorage.setItem(`${RESEARCH_TOPIC_ASSISTANT_SNAPSHOT_PREFIX}${topicId}`, JSON.stringify(snapshot));
  } catch {
    // Large conversations may exceed storage quota; session resume still works.
  }
}

export function startFreshResearchTopicAssistant(topicId: string): void {
  setResearchTopicChatState(topicId, undefined);
  try {
    sessionStorage.removeItem(`${RESEARCH_TOPIC_ASSISTANT_SNAPSHOT_PREFIX}${topicId}`);
  } catch {
    // Starting fresh still works in memory when storage is unavailable.
  }
}

export function clearDeletedResearchTopicSessionState(sessionId: string): void {
  const normalizedSessionId = sessionId.trim();
  if (!normalizedSessionId) return;
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index);
      if (!key || (!key.startsWith(RESEARCH_TOPIC_CHAT_STATE_PREFIX)
        && !key.startsWith(RESEARCH_TOPIC_ASSISTANT_SNAPSHOT_PREFIX))) continue;
      const stored = sessionStorage.getItem(key);
      if (!stored) continue;
      try {
        const parsed = JSON.parse(stored) as { sessionId?: unknown };
        if (parsed.sessionId !== normalizedSessionId) continue;
        if (key.startsWith(RESEARCH_TOPIC_CHAT_STATE_PREFIX)) {
          sessionStorage.setItem(key, JSON.stringify({ sessionId: null } satisfies StoredResearchTopicChatState));
        } else {
          sessionStorage.removeItem(key);
        }
      } catch {
        // Ignore unrelated or malformed storage entries.
      }
    }
  } catch {
    // Resume cleanup is best effort only.
  }
}

export function clearResearchTopicResumeState(topicId: string): void {
  try {
    sessionStorage.removeItem(storageKey(topicId));
    sessionStorage.removeItem(`${RESEARCH_TOPIC_ASSISTANT_SNAPSHOT_PREFIX}${topicId}`);
    if (sessionStorage.getItem(LAST_RESEARCH_TOPIC_ID_KEY) === topicId) {
      sessionStorage.removeItem(LAST_RESEARCH_TOPIC_ID_KEY);
    }
    const assistantMode = getLastInvestmentAssistantMode();
    if (assistantMode?.mode === 'topic' && assistantMode.topicId === topicId) {
      sessionStorage.removeItem(LAST_INVESTMENT_ASSISTANT_MODE_KEY);
    }
  } catch {
    // Ignore unavailable storage.
  }
}
