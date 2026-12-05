// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrivacyPage, TermsPage } from '../src/site/LegalPages.js';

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
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () => new Response(null, { status: 401 })),
  );
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  vi.unstubAllGlobals();
});

describe('PrivacyPage and TermsPage', () => {
  it('renders the Privacy Policy page with cookie and OTP data disclosures', async () => {
    await renderPage(<PrivacyPage />);

    expect(document.title).toBe('Privacy Policy — Commander Auth');
    expect(container.querySelector('h1')?.textContent).toBe('Privacy Policy');
    expect(container.textContent).toContain('cauth_session');
    expect(container.querySelector('a[href="/terms"]')).not.toBeNull();
  });

  it('renders the Terms of Service page with link to the user guide and privacy policy', async () => {
    await renderPage(<TermsPage />);

    expect(document.title).toBe('Terms of Service — Commander Auth');
    expect(container.querySelector('h1')?.textContent).toBe('Terms of Service');
    expect(container.querySelector('a[href="/dashboard/guide"]')).not.toBeNull();
    expect(container.querySelector('a[href="/privacy"]')).not.toBeNull();
  });
});
