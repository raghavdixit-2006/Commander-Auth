import { Children, isValidElement, type ReactNode, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import userGuide from '../content/user-guide.md?raw';
import { BrandMark } from '../shared/BrandMark.js';
import { copyText } from '../shared/clipboard.js';

const KEY_STORAGE = 'cauth.console.key';
const RESET_MS = 2000;

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }

  if (Array.isArray(node)) {
    return node.map(textOf).join('');
  }

  if (isValidElement<{ children?: ReactNode }>(node)) {
    return textOf(node.props.children);
  }

  return '';
}

function PromptBlock({ code }: { code: string }) {
  const [label, setLabel] = useState('Copy');
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
      }
    };
  }, []);

  async function copy(): Promise<void> {
    const ok = await copyText(code);

    setLabel(ok ? 'Copied' : 'Press Ctrl+C');
    setCopied(true);

    if (timer.current !== null) {
      window.clearTimeout(timer.current);
    }

    timer.current = window.setTimeout(() => {
      setLabel('Copy');
      setCopied(false);
    }, RESET_MS);
  }

  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-label">Prompt for your AI agent</span>
        <button
          className={`code-copy${copied ? ' is-copied' : ''}`}
          type="button"
          onClick={() => void copy()}
        >
          {label}
        </button>
      </div>
      <pre>
        <code className="language-prompt">{code}</code>
      </pre>
    </div>
  );
}

export function App() {
  const [brandHref, setBrandHref] = useState('/');

  useEffect(() => {
    const key = sessionStorage.getItem(KEY_STORAGE) ?? '';
    const headers: Record<string, string> = {};
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    let cancelled = false;

    if (key !== '') {
      headers.authorization = `Bearer ${key}`;
    }

    void fetch('/v1/console/me', {
      credentials: 'same-origin',
      headers,
      signal: controller.signal,
    })
      .then((response) => {
        if (!cancelled && response.ok) {
          setBrandHref('/dashboard/');
        }
      })
      .catch(() => {
        // Stay on the landing page when the session cannot be checked.
      })
      .finally(() => window.clearTimeout(timer));

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <>
      <header className="doc-top">
        <a className="doc-brand" href={brandHref}>
          <BrandMark className="doc-mark" />
          <span className="doc-wordmark">Commander Auth</span>
          <span className="doc-tag">User guide</span>
        </a>
        <a className="doc-back" href="/dashboard/">
          Back to console
        </a>
      </header>

      <main className="doc">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            pre({ children }) {
              const first = Children.toArray(children)[0];

              if (
                isValidElement<{ className?: string; children?: ReactNode }>(first) &&
                (first.props.className ?? '').split(' ').includes('language-prompt')
              ) {
                return <PromptBlock code={textOf(first.props.children)} />;
              }

              return <pre>{children}</pre>;
            },
            table({ children }) {
              return (
                <div className="table-wrap">
                  <table>{children}</table>
                </div>
              );
            },
          }}
        >
          {userGuide}
        </ReactMarkdown>
      </main>

      <footer className="doc-foot">
        <span>Commander Auth · Email OTP as a service</span>
        <a href="/dashboard/">Console</a>
      </footer>
    </>
  );
}
