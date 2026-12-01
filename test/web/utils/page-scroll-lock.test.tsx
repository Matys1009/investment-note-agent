import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePageScrollLock } from '@/utils/page-scroll-lock';

function ScrollLock({ locked }: { locked: boolean }) {
  usePageScrollLock(locked);
  return null;
}

describe('usePageScrollLock', () => {
  const originalWindowScrollTo = window.scrollTo;

  beforeEach(() => {
    window.scrollTo = vi.fn();
  });

  afterEach(() => {
    cleanup();
    window.scrollTo = originalWindowScrollTo;
    vi.clearAllMocks();
  });

  it('keeps the page locked until every stacked modal releases its lock', () => {
    const { rerender } = render(
      <>
        <ScrollLock locked />
        <ScrollLock locked />
      </>,
    );

    expect(document.body.style.position).toBe('fixed');

    rerender(
      <>
        <ScrollLock locked />
        <ScrollLock locked={false} />
      </>,
    );

    expect(document.body.style.position).toBe('fixed');
    expect(window.scrollTo).not.toHaveBeenCalled();

    rerender(
      <>
        <ScrollLock locked={false} />
        <ScrollLock locked={false} />
      </>,
    );

    expect(document.body.style.position).toBe('');
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
  });
});
