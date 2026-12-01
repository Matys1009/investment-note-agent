import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export interface SheetHeightOptions {
  ratio: number;
  preferredMin: number;
  hardMin: number;
  topGap?: number;
}

const DEFAULT_VIEWPORT_HEIGHT = 667;
const VIEWPORT_RESTORE_EVENT = 'app:mobile-viewport-restore';
const VIEWPORT_RESTORE_DURATION_MS = 800;
const KEYBOARD_BACKDROP_DISMISS_DELAY_MS = 800;

interface ViewportRestore {
  height: number;
  width: number;
  expiresAt: number;
}

interface KeyboardViewportSession {
  baselineHeight: number;
  baselineLayoutHeight: number;
  width: number;
  didShrink: boolean;
}

let viewportRestore: ViewportRestore | null = null;
let keyboardViewportSession: KeyboardViewportSession | null = null;

function getActiveViewportRestore(rawHeight: number): ViewportRestore | null {
  if (!viewportRestore) return null;

  const widthChanged = Math.abs(window.innerWidth - viewportRestore.width) > 80;
  const rawOffsetTop = Math.max(0, Math.round(window.visualViewport?.offsetTop ?? 0));
  const viewportCaughtUp = rawHeight >= viewportRestore.height - 2 && rawOffsetTop <= 2;
  if (widthChanged || viewportCaughtUp || Date.now() >= viewportRestore.expiresAt) {
    viewportRestore = null;
    keyboardViewportSession = null;
    return null;
  }

  return viewportRestore;
}

function getRawMobileViewportHeight(): number {
  const viewportHeight = window.visualViewport?.height;
  const layoutHeight = window.innerHeight || document.documentElement.clientHeight;
  const layoutAlreadyResized = keyboardViewportSession
    && layoutHeight < keyboardViewportSession.baselineLayoutHeight - 80;

  // With interactive-widget=resizes-content, some mobile browsers shrink the
  // layout viewport and then report an even smaller visual viewport. Using the
  // latter subtracts the keyboard twice and leaves a large gap above it. When
  // the layout viewport has already materially shrunk during this keyboard
  // session, it is the correct available height for fixed app surfaces.
  const height = layoutAlreadyResized
    ? Math.max(layoutHeight, viewportHeight || 0)
    : viewportHeight || layoutHeight;
  return Math.max(1, Math.round(height));
}

export function getMobileViewportHeight(): number {
  if (typeof window === 'undefined') {
    return DEFAULT_VIEWPORT_HEIGHT;
  }

  const rawHeight = getRawMobileViewportHeight();
  return getActiveViewportRestore(rawHeight)?.height ?? rawHeight;
}

export function cancelMobileViewportRestore(): void {
  viewportRestore = null;
  keyboardViewportSession = null;
}

export function beginMobileKeyboardViewportSession(baselineHeight: number): void {
  if (typeof window === 'undefined') return;

  viewportRestore = null;
  keyboardViewportSession = {
    baselineHeight: Math.max(1, Math.round(baselineHeight)),
    baselineLayoutHeight: Math.max(
      1,
      Math.round(window.innerHeight || document.documentElement.clientHeight),
    ),
    width: window.innerWidth,
    didShrink: false,
  };
}

export function restoreMobileViewportAfterKeyboardDismissal(height: number): void {
  if (typeof window === 'undefined') return;

  viewportRestore = {
    height: Math.max(1, Math.round(height)),
    width: window.innerWidth,
    expiresAt: Date.now() + VIEWPORT_RESTORE_DURATION_MS,
  };
  keyboardViewportSession = {
    baselineHeight: Math.max(1, Math.round(height)),
    baselineLayoutHeight: Math.max(
      1,
      Math.round(window.innerHeight || document.documentElement.clientHeight),
    ),
    width: window.innerWidth,
    didShrink: true,
  };
  // Update the CSS contract even when the caller is rendered outside the main
  // app shell (for example, an isolated portal or component test). Subscribers
  // still receive the event below so React state catches up on the same turn.
  syncViewportCssVariable(viewportRestore.height);
  window.dispatchEvent(new Event(VIEWPORT_RESTORE_EVENT));
}

export function clampSheetHeight(
  viewportHeight: number,
  { ratio, preferredMin, hardMin, topGap = 12 }: SheetHeightOptions,
): number {
  // A minimum height is only a preference once the visible viewport becomes
  // smaller than it (for example in landscape or while the iOS keyboard is
  // open). The physical viewport is the hard boundary: returning a value
  // larger than it makes a bottom sheet render past the top edge.
  const available = Math.max(1, Math.round(viewportHeight) - topGap);
  const desired = Math.max(
    hardMin,
    preferredMin,
    Math.round(viewportHeight * ratio),
  );
  return Math.min(desired, available);
}

export function focusWithoutViewportScroll(element: HTMLElement | null): void {
  if (!element) return;
  try {
    element.focus({ preventScroll: true });
  } catch {
    element.focus();
  }
}

function isKeyboardTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target.isContentEditable
    || Boolean(target.closest('[contenteditable="true"]'));
}

export function useKeyboardBackdrop(enabled = true) {
  const [visible, setVisible] = useState(false);
  const dismissTimerRef = useRef<number | null>(null);

  const clearDismissTimer = useCallback(() => {
    if (dismissTimerRef.current === null) return;
    window.clearTimeout(dismissTimerRef.current);
    dismissTimerRef.current = null;
  }, []);

  const show = useCallback(() => {
    clearDismissTimer();
    setVisible(true);
  }, [clearDismissTimer]);

  const hideAfterDismissal = useCallback(() => {
    clearDismissTimer();
    dismissTimerRef.current = window.setTimeout(() => {
      setVisible(false);
      dismissTimerRef.current = null;
    }, KEYBOARD_BACKDROP_DISMISS_DELAY_MS);
  }, [clearDismissTimer]);

  const onFocusCapture = useCallback((event: ReactFocusEvent<HTMLElement>) => {
    if (isKeyboardTextEntry(event.target)) show();
  }, [show]);

  const onBlurCapture = useCallback((event: ReactFocusEvent<HTMLElement>) => {
    if (isKeyboardTextEntry(event.target)) hideAfterDismissal();
  }, [hideAfterDismissal]);

  useEffect(() => {
    if (!enabled) {
      clearDismissTimer();
      setVisible(false);
    }
  }, [clearDismissTimer, enabled]);

  useEffect(() => clearDismissTimer, [clearDismissTimer]);

  return {
    visible,
    onFocusCapture,
    onBlurCapture,
    show,
    hideAfterDismissal,
  };
}

/**
 * Keeps fixed mobile surfaces on their pre-keyboard viewport while Safari
 * finishes dismissing the keyboard. Attach the returned capture handlers to
 * the closest stable element containing all related text inputs.
 */
export function useMobileKeyboardViewportSession(
  enabled = true,
  stabilizeOpeningViewport = false,
) {
  const baselineHeightRef = useRef(getMobileViewportHeight());
  const activeRef = useRef(false);
  const preparedRef = useRef(false);
  const restoreTimerRef = useRef<number | null>(null);

  const clearRestoreTimer = useCallback(() => {
    if (restoreTimerRef.current === null) return;
    window.clearTimeout(restoreTimerRef.current);
    restoreTimerRef.current = null;
  }, []);

  const restore = useCallback(() => {
    clearRestoreTimer();
    preparedRef.current = false;
    if (!activeRef.current) return;
    restoreMobileViewportAfterKeyboardDismissal(baselineHeightRef.current);
    activeRef.current = false;
  }, [clearRestoreTimer]);

  const onPointerDownCapture = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (!enabled || activeRef.current || !isKeyboardTextEntry(event.target)) return;
    // Pointer down happens before Safari starts resizing for the keyboard, so
    // it is the most reliable point to capture the uncompressed viewport.
    baselineHeightRef.current = getMobileViewportHeight();
    preparedRef.current = true;
  }, [enabled]);

  const beginSession = useCallback(() => {
    if (!enabled) return;
    clearRestoreTimer();
    if (activeRef.current) return;
    if (!preparedRef.current) {
      baselineHeightRef.current = getMobileViewportHeight();
    }
    preparedRef.current = false;
    if (stabilizeOpeningViewport) {
      beginMobileKeyboardViewportSession(baselineHeightRef.current);
    }
    activeRef.current = true;
  }, [clearRestoreTimer, enabled, stabilizeOpeningViewport]);

  const onFocusCapture = useCallback((event: ReactFocusEvent<HTMLElement>) => {
    if (!isKeyboardTextEntry(event.target)) return;
    beginSession();
  }, [beginSession]);

  const onBlurCapture = useCallback((event: ReactFocusEvent<HTMLElement>) => {
    if (!enabled || !activeRef.current || !isKeyboardTextEntry(event.target)) return;

    const surface = event.currentTarget;
    const nextTarget = event.relatedTarget;
    if (isKeyboardTextEntry(nextTarget) && surface.contains(nextTarget as Node)) return;

    clearRestoreTimer();
    restoreTimerRef.current = window.setTimeout(() => {
      restoreTimerRef.current = null;
      const activeElement = document.activeElement;
      if (isKeyboardTextEntry(activeElement) && surface.contains(activeElement)) return;
      restore();
    }, 0);
  }, [clearRestoreTimer, enabled, restore]);

  useEffect(() => {
    if (!enabled) restore();
  }, [enabled, restore]);

  useEffect(() => () => restore(), [restore]);

  return {
    handlers: { onPointerDownCapture, onFocusCapture, onBlurCapture },
    beginSession,
    restoreSession: restore,
  };
}

function syncViewportCssVariable(height: number): void {
  if (typeof document === 'undefined') {
    return;
  }

  const rawHeight = getRawMobileViewportHeight();
  const restoring = getActiveViewportRestore(rawHeight) !== null;
  const rawOffsetTop = Math.max(0, Math.round(window.visualViewport?.offsetTop ?? 0));
  let offsetTop = restoring ? 0 : rawOffsetTop;

  if (!restoring && keyboardViewportSession) {
    const widthChanged = Math.abs(window.innerWidth - keyboardViewportSession.width) > 80;
    if (widthChanged) {
      keyboardViewportSession = null;
    } else {
      if (rawHeight < keyboardViewportSession.baselineHeight - 80) {
        keyboardViewportSession.didShrink = true;
      }
      const keyboardSettledClosed = keyboardViewportSession.didShrink
        && rawHeight >= keyboardViewportSession.baselineHeight - 2
        && rawOffsetTop <= 2;
      if (keyboardSettledClosed) {
        keyboardViewportSession = null;
      } else {
        // Safari can briefly report a pan offset before the keyboard has
        // actually reduced the visible viewport. Ignore that opening spike,
        // but once the viewport has shrunk, follow its real top edge. Keeping
        // the offset pinned to zero for the whole session anchors fixed sheets
        // to the layout viewport and lets Safari clip their headers above the
        // visible screen.
        offsetTop = keyboardViewportSession.didShrink ? rawOffsetTop : 0;
      }
    }
  }

  document.documentElement.style.setProperty('--app-viewport-height', `${height}px`);
  document.documentElement.style.setProperty(
    '--app-viewport-offset-top',
    `${offsetTop}px`,
  );
}

export function useMobileViewportHeight(enabled = true): number {
  const [viewportHeight, setViewportHeight] = useState(getMobileViewportHeight);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }

    let frameId = 0;

    const update = () => {
      const nextHeight = getMobileViewportHeight();

      // Keep fixed surfaces attached to Safari's visual viewport in the same
      // event turn. Waiting for React (or repeatedly postponing the frame while
      // the keyboard animates) briefly leaves them positioned against the old
      // viewport, which looks like an upward push followed by a snap back.
      syncViewportCssVariable(nextHeight);

      if (frameId) return;

      frameId = requestAnimationFrame(() => {
        const latestHeight = getMobileViewportHeight();
        syncViewportCssVariable(latestHeight);
        setViewportHeight(latestHeight);
        frameId = 0;
      });
    };

    update();

    const visualViewport = window.visualViewport;
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    window.addEventListener(VIEWPORT_RESTORE_EVENT, update);
    visualViewport?.addEventListener('resize', update);
    visualViewport?.addEventListener('scroll', update);

    return () => {
      if (frameId) {
        cancelAnimationFrame(frameId);
      }

      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.removeEventListener(VIEWPORT_RESTORE_EVENT, update);
      visualViewport?.removeEventListener('resize', update);
      visualViewport?.removeEventListener('scroll', update);
    };
  }, [enabled]);

  return viewportHeight;
}
