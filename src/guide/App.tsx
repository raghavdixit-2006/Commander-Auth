import {
  Children,
  type HTMLAttributes,
  isValidElement,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  LuCheck,
  LuChevronDown,
  LuChevronRight,
  LuChevronUp,
  LuCopy,
  LuPanelLeftClose,
  LuPanelLeftOpen,
  LuSearch,
  LuX,
} from 'react-icons/lu';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import userGuide from '../content/user-guide.md?raw';
import { copyText } from '../shared/clipboard.js';
import { TopNav } from '../shared/TopNav.js';
import '../shared/top-nav.css';
import { extractGuideIndex, type GuideSection, slugifyHeading } from './headings.js';

const KEY_STORAGE = 'cauth.console.key';
const RESET_MS = 2000;
const DESKTOP_MEDIA = '(min-width: 1024px)';

const LANGUAGE_LABELS: Record<string, string> = {
  bash: 'macOS / Linux · cURL',
  sh: 'Shell',
  cmd: 'Windows CMD · cURL',
  powershell: 'PowerShell',
  json: 'JSON',
  typescript: 'TypeScript',
  ts: 'TypeScript',
  javascript: 'JavaScript',
  js: 'JavaScript',
  python: 'Python',
  py: 'Python',
  text: 'Configuration',
  prompt: 'Prompt for your AI agent',
};

interface MarkdownNodePosition {
  position?: {
    start?: {
      line?: number;
    };
  };
}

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

function getIsDesktopViewport(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }

  if (typeof window.matchMedia === 'function') {
    return window.matchMedia(DESKTOP_MEDIA).matches;
  }

  return window.innerWidth >= 1024;
}

interface CodePanelProps {
  code: string;
  languageClassName: string;
  isPrompt: boolean;
}

function CodePanel({ code, languageClassName, isPrompt }: CodePanelProps) {
  const [label, setLabel] = useState('Copy');
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
      }
    };
  }, []);

  const rawLang = languageClassName
    .split(/\s+/)
    .find((token) => token.startsWith('language-'))
    ?.slice('language-'.length)
    .toLowerCase();

  const headerLabel =
    (rawLang && LANGUAGE_LABELS[rawLang]) || (isPrompt ? 'Prompt for your AI agent' : 'Example');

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

  const blockClass = isPrompt ? 'code-block' : 'snippet-block';
  const copyClass = isPrompt ? 'code-copy' : 'snippet-copy';

  if (isPrompt) {
    const trimmedCode = code.replace(/\n$/, '');
    const firstLine = trimmedCode.split(/\r?\n/, 1)[0] ?? trimmedCode;

    return (
      <div className="code-block code-block--prompt" data-expanded={expanded ? 'true' : 'false'}>
        <div className="code-head">
          <span className="code-label">{headerLabel}</span>
          <div className="code-head-actions">
            <button
              className="prompt-state-toggle"
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
            >
              {expanded ? (
                <>
                  <span>Hide</span>
                  <LuChevronUp className="code-copy-icon" aria-hidden="true" />
                </>
              ) : (
                <>
                  <span>Expand</span>
                  <LuChevronDown className="code-copy-icon" aria-hidden="true" />
                </>
              )}
            </button>
            <button
              className={`${copyClass}${copied ? ' is-copied' : ''}`}
              type="button"
              onClick={() => void copy()}
            >
              {copied ? (
                <LuCheck className="code-copy-icon" aria-hidden="true" />
              ) : (
                <LuCopy className="code-copy-icon" aria-hidden="true" />
              )}
              <span>{label}</span>
            </button>
          </div>
        </div>

        {!expanded && (
          <button
            type="button"
            className="prompt-preview-box"
            aria-expanded={false}
            onClick={() => setExpanded(true)}
          >
            <span className="prompt-preview-line">{firstLine}</span>
            <span className="prompt-preview-hint">Click to read full prompt</span>
          </button>
        )}

        <pre className="prompt-full-pre" aria-hidden={!expanded}>
          <code className={languageClassName || undefined}>{code}</code>
        </pre>
      </div>
    );
  }

  return (
    <div className={blockClass}>
      <div className="code-head">
        <span className="code-label">{headerLabel}</span>
        <button
          className={`${copyClass}${copied ? ' is-copied' : ''}`}
          type="button"
          onClick={() => void copy()}
        >
          {copied ? (
            <LuCheck className="code-copy-icon" aria-hidden="true" />
          ) : (
            <LuCopy className="code-copy-icon" aria-hidden="true" />
          )}
          <span>{label}</span>
        </button>
      </div>
      <pre>
        <code className={languageClassName || undefined}>{code}</code>
      </pre>
    </div>
  );
}

interface GuideHeadingProps extends HTMLAttributes<HTMLHeadingElement> {
  node?: MarkdownNodePosition;
  idByLine: Map<number, string>;
  sectionById: Map<string, GuideSection>;
  level: 2 | 3;
}

function GuideHeading({ node, idByLine, sectionById, level, children }: GuideHeadingProps) {
  const line = node?.position?.start?.line ?? -1;
  const fallbackSlug = slugifyHeading(textOf(children));
  const id = idByLine.get(line) ?? fallbackSlug;

  if (level === 2) {
    const section = sectionById.get(id);
    return (
      <h2 id={id} data-guide-heading="true" className="doc-chapter">
        {section && <span className="doc-chapter-num">{section.number}.</span>}
        <span>{children}</span>
      </h2>
    );
  }

  return (
    <h3 id={id} data-guide-heading="true">
      {children}
    </h3>
  );
}

export function App() {
  const guideIndex = useMemo(() => extractGuideIndex(userGuide), []);
  const sectionById = useMemo(
    () => new Map(guideIndex.sections.map((section) => [section.id, section])),
    [guideIndex.sections],
  );
  const parentById = useMemo(() => {
    const map = new Map<string, string>();
    for (const section of guideIndex.sections) {
      map.set(section.id, section.id);
      for (const item of section.items) {
        map.set(item.id, section.id);
      }
    }
    return map;
  }, [guideIndex.sections]);

  const [brandHref, setBrandHref] = useState('/');
  const [isDesktop, setIsDesktop] = useState<boolean>(getIsDesktopViewport);
  const [indexOpen, setIndexOpen] = useState<boolean>(getIsDesktopViewport);
  const [activeId, setActiveId] = useState<string>(guideIndex.sections[0]?.id ?? '');
  const [filterQuery, setFilterQuery] = useState('');
  const [expandedChapters, setExpandedChapters] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const [idx, section] of guideIndex.sections.entries()) {
      initial[section.id] = idx < 2;
    }
    return initial;
  });

  const articleRef = useRef<HTMLElement | null>(null);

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

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const media = window.matchMedia(DESKTOP_MEDIA);
    const onChange = (event: MediaQueryListEvent) => {
      setIsDesktop(event.matches);
      setIndexOpen(event.matches);
    };

    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (isDesktop || !indexOpen) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIndexOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDesktop, indexOpen]);

  useEffect(() => {
    const rootEl = articleRef.current;
    if (!rootEl || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const headings = Array.from(
      rootEl.querySelectorAll<HTMLElement>('[data-guide-heading="true"]'),
    );
    if (headings.length === 0) {
      return;
    }

    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const targetId = entry.target.id;
          if (!targetId) {
            continue;
          }
          if (entry.isIntersecting) {
            visible.add(targetId);
          } else {
            visible.delete(targetId);
          }
        }

        const firstVisible = headings.find((heading) => visible.has(heading.id));
        if (firstVisible?.id) {
          setActiveId(firstVisible.id);
        }
      },
      { rootMargin: '-18% 0px -68% 0px', threshold: [0, 1] },
    );

    for (const heading of headings) {
      observer.observe(heading);
    }

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const parentId = parentById.get(activeId);
    if (!parentId) {
      return;
    }

    setExpandedChapters((current) =>
      current[parentId] ? current : { ...current, [parentId]: true },
    );
  }, [activeId, parentById]);

  const normalizedQuery = filterQuery.trim().toLowerCase();
  const filteredSections = useMemo(() => {
    if (!normalizedQuery) {
      return guideIndex.sections;
    }

    return guideIndex.sections
      .map((section) => {
        const chapterMatches = section.title.toLowerCase().includes(normalizedQuery);
        const matchingItems = section.items.filter((item) =>
          item.title.toLowerCase().includes(normalizedQuery),
        );

        if (chapterMatches) {
          return section;
        }

        if (matchingItems.length > 0) {
          return { ...section, items: matchingItems };
        }

        return null;
      })
      .filter((section): section is GuideSection => section !== null);
  }, [guideIndex.sections, normalizedQuery]);

  const activeChapter = sectionById.get(parentById.get(activeId) ?? '') ?? guideIndex.sections[0];

  const allExpanded =
    guideIndex.sections.length > 0 &&
    guideIndex.sections.every((section) => expandedChapters[section.id]);

  function toggleAllChapters(): void {
    const nextValue = !allExpanded;
    const nextState: Record<string, boolean> = {};
    for (const section of guideIndex.sections) {
      nextState[section.id] = nextValue;
    }
    setExpandedChapters(nextState);
  }

  function toggleChapter(sectionId: string): void {
    setExpandedChapters((current) => ({
      ...current,
      [sectionId]: !current[sectionId],
    }));
  }

  function handleNavigate(targetId: string, parentSectionId: string): void {
    setActiveId(targetId);
    setExpandedChapters((current) => ({
      ...current,
      [parentSectionId]: true,
    }));

    if (!isDesktop) {
      setIndexOpen(false);
    }
  }

  return (
    <div className="guide-page">
      <div className="guide-backdrop" aria-hidden="true" />

      <TopNav
        brandHref={brandHref}
        brandAriaLabel="Commander Auth home"
        sectionTitle="User guide"
        links={[]}
        actions={[{ label: 'Back to console', href: '/dashboard/', variant: 'primary' }]}
      />

      {!isDesktop && (
        <div className="guide-mobile-bar">
          <button
            type="button"
            className="guide-mobile-expand"
            aria-controls="guide-index"
            aria-expanded={indexOpen}
            onClick={() => setIndexOpen((open) => !open)}
          >
            <LuPanelLeftOpen aria-hidden="true" />
            <span>Index</span>
          </button>
          {activeChapter && (
            <span className="guide-mobile-crumb">
              {activeChapter.number}. {activeChapter.title}
            </span>
          )}
        </div>
      )}

      {!indexOpen && isDesktop && (
        <aside className="guide-mini-rail" aria-label="Compact guide navigation">
          <button
            type="button"
            className="guide-expand-tab"
            aria-controls="guide-index"
            aria-expanded={false}
            aria-label="Expand guide index"
            title="Expand sidebar"
            onClick={() => setIndexOpen(true)}
          >
            <LuPanelLeftOpen className="guide-tab-icon" aria-hidden="true" />
          </button>

          <div className="guide-mini-divider" aria-hidden="true" />

          <nav className="guide-mini-nav" aria-label="Chapter quick navigation">
            <ol className="guide-mini-list">
              {guideIndex.sections.map((section) => {
                const isChapterActive = parentById.get(activeId) === section.id;

                return (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      className="guide-mini-link"
                      data-active={isChapterActive ? 'true' : 'false'}
                      title={`${section.number}. ${section.title}`}
                      aria-label={`${section.number}. ${section.title}`}
                      onClick={() => handleNavigate(section.id, section.id)}
                    >
                      {section.number}
                    </a>
                  </li>
                );
              })}
            </ol>
          </nav>
        </aside>
      )}

      {!isDesktop && indexOpen && (
        <div
          className="guide-drawer-scrim"
          aria-hidden="true"
          onClick={() => setIndexOpen(false)}
        />
      )}

      <div className="guide-shell" data-index={indexOpen ? 'open' : 'closed'}>
        <aside
          id="guide-index"
          className="guide-rail"
          data-open={indexOpen ? 'true' : 'false'}
          aria-label="Guide navigation"
        >
          <div className="guide-rail-head">
            <span className="guide-rail-heading">Contents</span>
            <div className="guide-rail-controls">
              <button
                type="button"
                className="guide-rail-action"
                onClick={toggleAllChapters}
                title={allExpanded ? 'Collapse all chapters' : 'Expand all chapters'}
              >
                {allExpanded ? 'Collapse' : 'Expand all'}
              </button>
              <button
                type="button"
                className="guide-rail-collapse"
                aria-controls="guide-index"
                aria-expanded={indexOpen}
                aria-label="Collapse guide index"
                onClick={() => setIndexOpen(false)}
              >
                <LuPanelLeftClose aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="guide-rail-filter">
            <LuSearch className="guide-filter-icon" aria-hidden="true" />
            <input
              type="search"
              className="guide-filter-input"
              value={filterQuery}
              placeholder="Filter..."
              aria-label="Filter guide index"
              onChange={(event) => setFilterQuery(event.target.value)}
            />
            {filterQuery && (
              <button
                type="button"
                className="guide-filter-clear"
                aria-label="Clear index filter"
                onClick={() => setFilterQuery('')}
              >
                <LuX aria-hidden="true" />
              </button>
            )}
          </div>

          <nav className="guide-index-nav" aria-label="Guide sections">
            {filteredSections.length === 0 ? (
              <p className="guide-index-empty">No sections match "{filterQuery.trim()}".</p>
            ) : (
              <ol className="guide-index-list">
                {filteredSections.map((section) => {
                  const isExpanded =
                    normalizedQuery !== '' || Boolean(expandedChapters[section.id]);
                  const isChapterActive = parentById.get(activeId) === section.id;
                  const panelId = `guide-group-${section.id}`;

                  return (
                    <li
                      key={section.id}
                      className="guide-index-chapter"
                      data-active={isChapterActive ? 'true' : 'false'}
                    >
                      <div className="guide-index-row">
                        <a
                          href={`#${section.id}`}
                          className="guide-index-link"
                          data-active={activeId === section.id ? 'true' : 'false'}
                          onClick={() => handleNavigate(section.id, section.id)}
                        >
                          <span className="guide-index-num">{section.number}.</span>
                          <span className="guide-index-label">{section.title}</span>
                        </a>

                        {section.items.length > 0 && (
                          <button
                            type="button"
                            className="guide-index-chevron"
                            aria-expanded={isExpanded}
                            aria-controls={panelId}
                            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${section.title} subsections`}
                            onClick={() => toggleChapter(section.id)}
                          >
                            {isExpanded ? (
                              <LuChevronDown aria-hidden="true" />
                            ) : (
                              <LuChevronRight aria-hidden="true" />
                            )}
                          </button>
                        )}
                      </div>

                      {section.items.length > 0 && isExpanded && (
                        <ul id={panelId} className="guide-sub-list">
                          {section.items.map((item) => (
                            <li key={item.id}>
                              <a
                                href={`#${item.id}`}
                                className="guide-sub-link"
                                data-active={activeId === item.id ? 'true' : 'false'}
                                onClick={() => handleNavigate(item.id, section.id)}
                              >
                                {item.title}
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </nav>
        </aside>

        <div className="guide-main-col">
          <main ref={articleRef} className="doc">
            <p className="guide-kicker">Documentation</p>

            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                h2({ node, children }) {
                  return (
                    <GuideHeading
                      node={node}
                      idByLine={guideIndex.idByLine}
                      sectionById={sectionById}
                      level={2}
                    >
                      {children}
                    </GuideHeading>
                  );
                },
                h3({ node, children }) {
                  return (
                    <GuideHeading
                      node={node}
                      idByLine={guideIndex.idByLine}
                      sectionById={sectionById}
                      level={3}
                    >
                      {children}
                    </GuideHeading>
                  );
                },
                pre({ children }) {
                  const first = Children.toArray(children)[0];

                  if (isValidElement<{ className?: string; children?: ReactNode }>(first)) {
                    const className = first.props.className ?? '';
                    const isPrompt = className.split(/\s+/).includes('language-prompt');
                    return (
                      <CodePanel
                        code={textOf(first.props.children)}
                        languageClassName={className}
                        isPrompt={isPrompt}
                      />
                    );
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
            <span>Commander Auth · Multi-tenant email OTP infrastructure</span>
            <div className="doc-foot-links">
              <a href="/">Overview</a>
              <a href="/dashboard/">Console</a>
              <a href="/privacy">Privacy</a>
              <a href="/terms">Terms</a>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
