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

  it('collapses the AI coding assistant prompt into a clickable box showing only the first line until clicked', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    await renderGuide();

    const promptBlock = container.querySelector<HTMLElement>('.code-block--prompt');
    const previewButton = container.querySelector<HTMLButtonElement>('.prompt-preview-box');
    const firstChapter = container.querySelector<HTMLElement>('.doc-chapter');

    expect(firstChapter?.id).toBe('ai-coding-assistant-prompt');
    expect(promptBlock?.getAttribute('data-expanded')).toBe('false');
    expect(previewButton).not.toBeNull();
    expect(previewButton?.textContent).toContain(
      'You are adding email OTP (one-time passcode) verification to my application using Commander Auth as the verification provider.',
    );
    expect(previewButton?.textContent).not.toContain('ROLE OF COMMANDER AUTH');

    await act(async () => {
      previewButton?.click();
    });

    expect(promptBlock?.getAttribute('data-expanded')).toBe('true');
    expect(container.querySelector('.prompt-preview-box')).toBeNull();
    expect(container.querySelector('.prompt-full-pre')?.textContent).toContain(
      'ROLE OF COMMANDER AUTH',
    );

    const toggleButton = container.querySelector<HTMLButtonElement>('.prompt-state-toggle');
    expect(toggleButton?.textContent).toBe('Hide');

    await act(async () => {
      toggleButton?.click();
    });

    expect(promptBlock?.getAttribute('data-expanded')).toBe('false');
    expect(container.querySelector('.prompt-preview-box')).not.toBeNull();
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

  it('renders an indexed, collapsible left sidebar matching section headings and production-only copy', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    await renderGuide();

    const links = Array.from(container.querySelectorAll<HTMLAnchorElement>('.guide-index-link'));
    expect(links.length).toBeGreaterThanOrEqual(8);

    for (const link of links) {
      const targetId = link.getAttribute('href')?.replace(/^#/, '') ?? '';
      expect(targetId).not.toBe('');
      expect(container.querySelector(`#${targetId}`)).not.toBeNull();
    }

    const rail = container.querySelector<HTMLElement>('#guide-index');
    expect(rail?.getAttribute('data-open')).toBe('true');

    const collapseButton = container.querySelector<HTMLButtonElement>('.guide-rail-collapse');
    await act(async () => {
      collapseButton?.click();
    });

    expect(rail?.getAttribute('data-open')).toBe('false');
    const miniRail = container.querySelector<HTMLElement>('.guide-mini-rail');
    const expandTab = container.querySelector<HTMLButtonElement>('.guide-expand-tab');
    expect(miniRail).not.toBeNull();
    expect(expandTab).not.toBeNull();
    expect(miniRail?.querySelectorAll('.guide-mini-link').length).toBeGreaterThanOrEqual(8);

    await act(async () => {
      expandTab?.click();
    });

    expect(rail?.getAttribute('data-open')).toBe('true');

    const docText = container.querySelector('.doc')?.textContent ?? '';
    expect(docText).not.toMatch(
      /localhost|127\.0\.0\.1|Mailpit|postman_collection|OTP_TTL_SECONDS|pnpm create-/i,
    );
    expect(container.querySelector('.doc-chapter-num')?.textContent).toBe('1.');
    expect(container.querySelector('.guide-index-num')?.textContent).toBe('1.');
  });

  it('filters the guide index by keyword', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    await renderGuide();

    const input = container.querySelector<HTMLInputElement>('.guide-filter-input');
    expect(input).not.toBeNull();

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(input, 'RFC 9457');
      input?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const visibleChapters = container.querySelectorAll('.guide-index-chapter');
    expect(visibleChapters.length).toBe(1);
    expect(visibleChapters[0]?.textContent).toContain('Error reference');
  });
});
