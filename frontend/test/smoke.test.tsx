// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function stubBrowserApis(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
  stubBrowserApis();

  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 'UNAUTHORIZED', detail: 'Authentication required.' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const entries = [
  ['site', () => import('../src/site/main.js')],
  ['console', () => import('../src/console/main.js')],
  ['guide', () => import('../src/guide/main.js')],
] as const;

describe('HTML entry mounts', () => {
  it.each(entries)('mounts the %s entry without throwing', async (_name, load) => {
    await act(async () => {
      await load();
    });

    const root = document.getElementById('root');

    expect(root).not.toBeNull();
    expect(root?.childElementCount).toBeGreaterThan(0);
  });
});
