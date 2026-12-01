import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  beginMobileKeyboardViewportSession,
  cancelMobileViewportRestore,
  clampSheetHeight,
  restoreMobileViewportAfterKeyboardDismissal,
  useMobileKeyboardViewportSession,
  useMobileViewportHeight,
} from '@/utils/mobile-viewport';

describe('clampSheetHeight', () => {
  it('never returns a sheet taller than the visible viewport', () => {
    expect(clampSheetHeight(210, {
      ratio: 0.75,
      preferredMin: 360,
      hardMin: 280,
      topGap: 12,
    })).toBe(198);
  });
});

describe('useMobileViewportHeight', () => {
  const originalVisualViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');
  const originalInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight');

  afterEach(() => {
    cancelMobileViewportRestore();
    document.documentElement.style.removeProperty('--app-viewport-height');
    document.documentElement.style.removeProperty('--app-viewport-offset-top');
    if (originalVisualViewport) {
      Object.defineProperty(window, 'visualViewport', originalVisualViewport);
    } else {
      Reflect.deleteProperty(window, 'visualViewport');
    }
    if (originalInnerHeight) {
      Object.defineProperty(window, 'innerHeight', originalInnerHeight);
    }
    vi.restoreAllMocks();
  });

  it('uses the resized layout viewport when the browser already resized content for the keyboard', async () => {
    const listeners = new Map<string, EventListener>();
    const viewport = {
      height: 800,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, listener: EventListener) => listeners.set(type, listener)),
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 800,
    });

    renderHook(() => useMobileViewportHeight(true));
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('800px');
    });

    act(() => beginMobileKeyboardViewportSession(800));
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 420,
    });
    viewport.height = 210;
    act(() => listeners.get('resize')?.(new Event('resize')));

    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('420px');
    });
  });

  it('ignores pre-resize Safari offsetTop spikes then follows the shrunken visual viewport', async () => {
    const listeners = new Map<string, EventListener>();
    const viewport = {
      height: 800,
      offsetTop: 0,
      addEventListener: vi.fn((type: string, listener: EventListener) => listeners.set(type, listener)),
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });

    renderHook(() => useMobileViewportHeight(true));
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('800px');
    });

    act(() => beginMobileKeyboardViewportSession(800));
    viewport.offsetTop = 196;
    act(() => listeners.get('scroll')?.(new Event('scroll')));

    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('800px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('0px');
    });

    viewport.height = 420;
    viewport.offsetTop = 160;
    act(() => listeners.get('resize')?.(new Event('resize')));

    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('420px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('160px');
    });
  });

  it('restores the pre-keyboard viewport immediately while Safari finishes dismissing it', async () => {
    const listeners = new Map<string, EventListener>();
    const viewport = {
      height: 420,
      offsetTop: 180,
      addEventListener: vi.fn((type: string, listener: EventListener) => listeners.set(type, listener)),
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });

    const { result } = renderHook(() => useMobileViewportHeight(true));
    await waitFor(() => expect(result.current).toBe(420));

    act(() => restoreMobileViewportAfterKeyboardDismissal(800));

    await waitFor(() => {
      expect(result.current).toBe(800);
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('800px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('0px');
    });

    act(() => listeners.get('resize')?.(new Event('resize')));
    expect(result.current).toBe(800);
  });

  it('syncs visual viewport height and top offset after keyboard viewport changes', async () => {
    const listeners = new Map<string, EventListener>();
    const viewport = {
      height: 420.4,
      offsetTop: 36.6,
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        listeners.set(type, listener);
      }),
      removeEventListener: vi.fn(),
    };

    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });

    const { result } = renderHook(() => useMobileViewportHeight(true));

    await waitFor(() => {
      expect(result.current).toBe(420);
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('420px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('37px');
    });

    viewport.height = 360.2;
    viewport.offsetTop = 12.1;
    act(() => listeners.get('resize')?.(new Event('resize')));

    await waitFor(() => {
      expect(result.current).toBe(360);
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('360px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('12px');
    });
  });

  it('restores a stale Safari viewport after blur without jumping between related inputs', async () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 800,
      offsetTop: 0,
    });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });

    function KeyboardSurface() {
      useMobileViewportHeight(true);
      const viewportSession = useMobileKeyboardViewportSession(true);
      return (
        <div {...viewportSession.handlers}>
          <input aria-label="第一个输入框" />
          <input aria-label="第二个输入框" />
        </div>
      );
    }

    render(<KeyboardSurface />);
    const first = screen.getByRole('textbox', { name: '第一个输入框' });
    const second = screen.getByRole('textbox', { name: '第二个输入框' });

    fireEvent.focus(first);
    viewport.height = 420;
    viewport.offsetTop = 160;
    viewport.dispatchEvent(new Event('resize'));
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('420px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('160px');
    });

    fireEvent.blur(first, { relatedTarget: second });
    fireEvent.focus(second, { relatedTarget: first });
    await new Promise((resolve) => window.setTimeout(resolve, 10));
    expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('420px');

    fireEvent.blur(second, { relatedTarget: null });
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('800px');
      expect(document.documentElement.style.getPropertyValue('--app-viewport-offset-top')).toBe('0px');
    });
  });
});
