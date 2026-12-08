// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Landing } from '../src/site/Landing.js';

let root: Root | null = null;
let container: HTMLDivElement;

async function renderPage(element: ReactElement): Promise<void> {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(element);
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
});

describe('Landing', () => {
  it('renders the headline, anchors, and flow content', async () => {
    await renderPage(<Landing signedIn={false} />);

    expect(container.querySelector('.lp-h1')?.textContent).toBe('Email verification, as an API.');
    expect(container.querySelector('a[href="#how"]')).not.toBeNull();
    expect(container.querySelector('a[href="#platform"]')).not.toBeNull();
    expect(container.querySelector('#how')).not.toBeNull();
    expect(container.querySelector('#platform')).not.toBeNull();

    expect(container.querySelectorAll('.lp-step')).toHaveLength(3);
    expect(container.querySelectorAll('.lp-trace-row')).toHaveLength(4);
    expect(container.querySelectorAll('.lp-guarantee')).toHaveLength(3);
  });

  it('keeps the footer copy and drops the old orb canvas', async () => {
    await renderPage(<Landing signedIn={false} />);

    const footer = container.querySelector('.lp-footer');
    expect(footer?.textContent).toContain('Email verification for any app.');
    expect(footer?.textContent).not.toContain('Fastify');
    expect(container.querySelector('canvas')).toBeNull();
  });
});
