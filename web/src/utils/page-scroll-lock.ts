import { useEffect } from 'react';

const SCROLLABLE_OVERFLOW_VALUES = new Set(['auto', 'scroll', 'overlay']);

interface SavedInlineStyles {
  htmlOverflow: string;
  htmlOverscrollBehavior: string;
  bodyOverflow: string;
  bodyOverscrollBehavior: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
}

let activeLockCount = 0;
let releaseActiveLock: (() => void) | null = null;

function canScrollableAncestorConsumeTouch(target: EventTarget | null, deltaY: number): boolean {
  let element = target instanceof Element
    ? target instanceof HTMLElement ? target : target.parentElement
    : null;

  while (element && element !== document.body && element !== document.documentElement) {
    const { overflowY } = window.getComputedStyle(element);
    if (SCROLLABLE_OVERFLOW_VALUES.has(overflowY) && element.scrollHeight > element.clientHeight) {
      const atTop = element.scrollTop <= 0;
      const atBottom = element.scrollTop + element.clientHeight >= element.scrollHeight - 1;
      if ((deltaY < 0 && !atBottom) || (deltaY > 0 && !atTop) || deltaY === 0) return true;
    }
    element = element.parentElement;
  }

  return false;
}

function applyPageScrollLock(): () => void {
  const html = document.documentElement;
  const body = document.body;
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const saved: SavedInlineStyles = {
    htmlOverflow: html.style.overflow,
    htmlOverscrollBehavior: html.style.overscrollBehavior,
    bodyOverflow: body.style.overflow,
    bodyOverscrollBehavior: body.style.overscrollBehavior,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
  };

  html.style.overflow = 'hidden';
  html.style.overscrollBehavior = 'none';
  body.style.overflow = 'hidden';
  body.style.overscrollBehavior = 'none';
  body.style.position = 'fixed';
  body.style.top = `${-scrollY}px`;
  body.style.left = `${-scrollX}px`;
  body.style.right = '0';
  body.style.width = '100%';

  let previousTouchY: number | null = null;

  const handleTouchStart = (event: TouchEvent) => {
    previousTouchY = event.touches.length === 1 ? event.touches[0].clientY : null;
  };

  const handleTouchMove = (event: TouchEvent) => {
    if (!event.cancelable || event.touches.length !== 1 || previousTouchY === null) return;

    const currentTouchY = event.touches[0].clientY;
    const deltaY = currentTouchY - previousTouchY;
    previousTouchY = currentTouchY;

    if (!canScrollableAncestorConsumeTouch(event.target, deltaY)) {
      event.preventDefault();
    }
  };

  const handleTouchEnd = () => {
    previousTouchY = null;
  };

  // iOS Safari can continue scrolling the document behind a fixed modal even
  // when html/body use overflow: hidden. Cancel touch gestures that do not
  // belong to a genuinely scrollable modal child, including scroll chaining
  // at that child's top and bottom edges.
  document.addEventListener('touchstart', handleTouchStart, { passive: true });
  document.addEventListener('touchmove', handleTouchMove, { passive: false });
  document.addEventListener('touchend', handleTouchEnd, { passive: true });
  document.addEventListener('touchcancel', handleTouchEnd, { passive: true });

  return () => {
    document.removeEventListener('touchstart', handleTouchStart);
    document.removeEventListener('touchmove', handleTouchMove);
    document.removeEventListener('touchend', handleTouchEnd);
    document.removeEventListener('touchcancel', handleTouchEnd);
    html.style.overflow = saved.htmlOverflow;
    html.style.overscrollBehavior = saved.htmlOverscrollBehavior;
    body.style.overflow = saved.bodyOverflow;
    body.style.overscrollBehavior = saved.bodyOverscrollBehavior;
    body.style.position = saved.bodyPosition;
    body.style.top = saved.bodyTop;
    body.style.left = saved.bodyLeft;
    body.style.right = saved.bodyRight;
    body.style.width = saved.bodyWidth;
    window.scrollTo(scrollX, scrollY);
  };
}

function acquirePageScrollLock(): () => void {
  if (activeLockCount === 0) {
    releaseActiveLock = applyPageScrollLock();
  }
  activeLockCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeLockCount = Math.max(0, activeLockCount - 1);
    if (activeLockCount === 0) {
      releaseActiveLock?.();
      releaseActiveLock = null;
    }
  };
}

/**
 * Maintenance note: every modal surface that covers an existing page—including
 * bottom sheets, drawers, dialogs, and nested overlays—must call this hook while
 * it is open. CSS overflow alone does not reliably prevent background scrolling
 * in iOS Safari. The lock is reference-counted, so nested modals should each
 * acquire their own lock instead of relying on a parent modal to stay mounted.
 */
export function usePageScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked || typeof window === 'undefined' || typeof document === 'undefined') return;
    return acquirePageScrollLock();
  }, [locked]);
}
