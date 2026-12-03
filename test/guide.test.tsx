// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/guide/App.js';

const writeText = vi.fn<(text: string) => Promise<void>>();

let root: Root | null = null;
let container: HTMLDivElement;

async function renderGuide(): Promise<void> {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(<App />);
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container.remove();
  vi.unstubAllGlobals();
});

describe('guide renderer', () => {
  it('renders markdown tables inside the responsive wrapper', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    await renderGuide();

    const tables = container.querySelectorAll('.table-wrap > table');

    expect(tables.length).toBeGreaterThan(0);
    expect(container.querySelector('.doc h1')?.textContent).toBe('Commander Auth user guide');
  });

  it('gives prompt fences a copy button that copies the fence text', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    await renderGuide();

    const code = container.querySelector<HTMLElement>('.code-block code.language-prompt');
    const button = container.querySelector<HTMLButtonElement>('.code-copy');

    expect(code).not.toBeNull();
    expect(button?.textContent).toBe('Copy');

    await act(async () => {
      button?.click();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]?.[0]).toContain('You are adding email OTP');
    expect(button?.textContent).toBe('Copied');
  });

  it('keeps the brand link on the landing page when the session probe fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    await renderGuide();

    expect(container.querySelector<HTMLAnchorElement>('.doc-brand')?.getAttribute('href')).toBe(
      '/',
    );
  });

  it('points the brand link at the console when the session probe succeeds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ user: {} }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    await renderGuide();

    expect(container.querySelector<HTMLAnchorElement>('.doc-brand')?.getAttribute('href')).toBe(
      '/dashboard/',
    );
  });
});
