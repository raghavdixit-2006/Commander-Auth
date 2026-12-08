// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReveal } from '../src/site/hooks.js';

type Rect = Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right' | 'width' | 'height' | 'x' | 'y'>;

function rect(top: number, height = 100): Rect {
  return { top, bottom: top + height, left: 0, right: 100, width: 100, height, x: 0, y: top };
}

class FakeObserver {
  static instances: FakeObserver[] = [];

  readonly observed = new Set<Element>();

  constructor(_callback: IntersectionObserverCallback) {
    FakeObserver.instances.push(this);
  }

  observe(element: Element): void {
    this.observed.add(element);
  }

  unobserve(element: Element): void {
    this.observed.delete(element);
  }

  disconnect(): void {
    this.observed.clear();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

function Harness() {
  useReveal();

  return (
    <>
      <div data-reveal id="top">
        Top
      </div>
      <div data-reveal id="below">
        Below
      </div>
    </>
  );
}

let root: Root | null = null;
let container: HTMLDivElement;
let belowTop = 900;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  FakeObserver.instances = [];
  belowTop = 900;

  vi.stubGlobal('IntersectionObserver', FakeObserver);
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ): DOMRect {
    return rect(this.id === 'below' ? belowTop : 0) as DOMRect;
  });
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function renderHarness(): Promise<void> {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(<Harness />);
  });
}

describe('useReveal', () => {
  it('shows above-the-fold content and arms only the content below it', async () => {
    await renderHarness();

    expect(container.querySelector('#top')?.classList.contains('is-visible')).toBe(true);
    expect(container.querySelector('#top')?.classList.contains('is-armed')).toBe(false);
    expect(container.querySelector('#below')?.classList.contains('is-armed')).toBe(true);
    expect(container.querySelector('#below')?.classList.contains('is-visible')).toBe(false);
  });

  it('reveals armed content when a scroll brings it into view', async () => {
    await renderHarness();

    belowTop = 120;

    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });

    expect(container.querySelector('#below')?.classList.contains('is-visible')).toBe(true);
  });

  it('reveals everything after the failsafe delay even without any scroll', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await renderHarness();

    expect(container.querySelector('#below')?.classList.contains('is-visible')).toBe(false);

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(container.querySelector('#below')?.classList.contains('is-visible')).toBe(true);
  });
});
