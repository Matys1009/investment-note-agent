const RETURN_TO_CHAT_KEY = 'investmentAssistantReturnToChat';
const RESUME_SESSION_KEY = 'investmentAssistantResumeSessionId';
const ASSISTANT_SNAPSHOT_KEY = 'investmentAssistantSnapshot';
const FULL_PAGE_STREAMING_KEY = 'investmentAssistantFullPageStreaming';
const SHEET_STREAMING_HANDOFF_KEY = 'investmentAssistantSheetStreamingHandoff';
const assistantSnapshotListeners = new Set<(snapshot: unknown) => void>();
let activeAssistantStreamStopper: (() => void) | null = null;

export function markReturnToChat(): void {
  try {
    sessionStorage.setItem(RETURN_TO_CHAT_KEY, '1');
  } catch {
    // ignore
  }
}

export function hasReturnToChat(): boolean {
  try {
    return sessionStorage.getItem(RETURN_TO_CHAT_KEY) === '1';
  } catch {
    return false;
  }
}

export function consumeReturnToChat(): boolean {
  try {
    const flag = sessionStorage.getItem(RETURN_TO_CHAT_KEY);
    if (flag) {
      sessionStorage.removeItem(RETURN_TO_CHAT_KEY);
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function setResumeSessionId(sessionId: string): void {
  try {
    sessionStorage.setItem(RESUME_SESSION_KEY, sessionId);
  } catch {
    // ignore
  }
}

export function getResumeSessionId(): string | undefined {
  try {
    return sessionStorage.getItem(RESUME_SESSION_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function clearResumeSessionId(): void {
  try {
    sessionStorage.removeItem(RESUME_SESSION_KEY);
  } catch {
    // ignore
  }
}


export function setAssistantSnapshot(snapshot: unknown): void {
  try {
    sessionStorage.setItem(ASSISTANT_SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore
  }
  assistantSnapshotListeners.forEach((listener) => listener(snapshot));
}

export function subscribeAssistantSnapshot(listener: (snapshot: unknown) => void): () => void {
  assistantSnapshotListeners.add(listener);
  return () => assistantSnapshotListeners.delete(listener);
}

export function getAssistantSnapshot<T>(): T | undefined {
  try {
    const stored = sessionStorage.getItem(ASSISTANT_SNAPSHOT_KEY);
    if (!stored) return undefined;
    return JSON.parse(stored) as T;
  } catch {
    clearAssistantSnapshot();
    return undefined;
  }
}

export function clearAssistantSnapshot(): void {
  try {
    sessionStorage.removeItem(ASSISTANT_SNAPSHOT_KEY);
  } catch {
    // ignore
  }
}

export function clearDeletedAssistantSessionState(sessionId: string): void {
  const normalizedSessionId = sessionId.trim();
  if (!normalizedSessionId) return;
  try {
    if (sessionStorage.getItem(RESUME_SESSION_KEY) === normalizedSessionId) {
      sessionStorage.removeItem(RESUME_SESSION_KEY);
    }
    const storedSnapshot = sessionStorage.getItem(ASSISTANT_SNAPSHOT_KEY);
    if (!storedSnapshot) return;
    const parsed = JSON.parse(storedSnapshot) as { sessionId?: unknown };
    if (parsed.sessionId === normalizedSessionId) {
      sessionStorage.removeItem(ASSISTANT_SNAPSHOT_KEY);
    }
  } catch {
    // Deleted-session cleanup is a best-effort resume safeguard.
  }
}

export function setFullPageAssistantStreaming(streaming: boolean): void {
  try {
    if (streaming) {
      sessionStorage.setItem(FULL_PAGE_STREAMING_KEY, '1');
    } else {
      sessionStorage.removeItem(FULL_PAGE_STREAMING_KEY);
    }
  } catch {
    // ignore
  }
}

export function isFullPageAssistantStreaming(): boolean {
  try {
    return sessionStorage.getItem(FULL_PAGE_STREAMING_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSheetAssistantStreamingHandoff(streaming: boolean): void {
  try {
    if (streaming) {
      sessionStorage.setItem(SHEET_STREAMING_HANDOFF_KEY, '1');
    } else {
      sessionStorage.removeItem(SHEET_STREAMING_HANDOFF_KEY);
    }
  } catch {
    // ignore
  }
}

export function isSheetAssistantStreamingHandoff(): boolean {
  try {
    return sessionStorage.getItem(SHEET_STREAMING_HANDOFF_KEY) === '1';
  } catch {
    return false;
  }
}

export function registerAssistantStreamStopper(stopper: () => void): () => void {
  activeAssistantStreamStopper = stopper;
  return () => {
    if (activeAssistantStreamStopper === stopper) {
      activeAssistantStreamStopper = null;
    }
  };
}

export function stopActiveAssistantStream(): void {
  const stopper = activeAssistantStreamStopper;
  activeAssistantStreamStopper = null;
  stopper?.();
}
