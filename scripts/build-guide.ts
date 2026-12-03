import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Builds the static console guide page from `docs/user-guide.md`.
 *
 * The console ships to Vercel as plain files, so the page cannot read the
 * markdown at runtime. This script renders the small Markdown subset the guide
 * uses into `public/dashboard/guide.html`, which is committed and served as a
 * static asset. Run `pnpm docs:guide` after editing the guide.
 */

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(REPO_ROOT, 'docs', 'user-guide.md');
const OUTPUT = join(REPO_ROOT, 'public', 'dashboard', 'guide.html');

const BLOCK_START = /^(```|#{1,6}\s|\|)|^\s*---+\s*$|^\s*([-*]|\d+\.)\s+/;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Inline spans: code, bold, and links. Code is swapped for a placeholder first
 * so bold or link syntax inside a code span is never interpreted.
 */
function renderInline(value: string): string {
  const codeSpans: string[] = [];
  let text = escapeHtml(value);

  text = text.replace(/`([^`]+)`/g, (_match, code: string) => {
    codeSpans.push(code);
    return `\uE000${codeSpans.length - 1}\uE000`;
  });

  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label: string, href: string) => {
    // Only same-page, relative, and absolute web targets are safe here. The
    // guide is trusted content, but a bad link should not become `javascript:`.
    const target = /^(https?:\/\/|\/|#|\.{0,2}\/)/.test(href) ? href : '#';
    return `<a href="${target}">${label}</a>`;
  });

  return text.replace(
    /\uE000(\d+)\uE000/g,
    (_match, index: string) => `<code>${codeSpans[Number(index)] ?? ''}</code>`,
  );
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

interface ListItemNode {
  text: string;
  children: ListNode[];
}

interface ListNode {
  ordered: boolean;
  items: ListItemNode[];
}

const LIST_ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;

/**
 * Parses one list block, recursing into indented items. Indentation decides
 * nesting, so an ordered step can carry a bullet list of options underneath.
 */
function parseList(
  lines: string[],
  start: number,
  indent: number,
): { node: ListNode; next: number } {
  const first = LIST_ITEM.exec(lines[start] ?? '');
  const node: ListNode = { ordered: /^\s*\d+\.\s+/.test(first?.[0] ?? ''), items: [] };
  let index = start;

  while (index < lines.length) {
    const match = LIST_ITEM.exec(lines[index] ?? '');

    if (!match) {
      break;
    }

    const lineIndent = (match[1] ?? '').length;

    // A shallower item belongs to a parent list; a deeper one is a child and
    // is consumed after this item's text.
    if (lineIndent !== indent) {
      break;
    }

    let text = match[3] ?? '';
    index += 1;

    // A wrapped item continues on an indented line that is not a new block.
    while (index < lines.length) {
      const next = lines[index] ?? '';

      if (next.trim() === '' || BLOCK_START.test(next) || !/^\s{2,}\S/.test(next)) {
        break;
      }

      text += ` ${next.trim()}`;
      index += 1;
    }

    const item: ListItemNode = { text, children: [] };

    while (index < lines.length) {
      const nested = LIST_ITEM.exec(lines[index] ?? '');

      if (!nested) {
        break;
      }

      const nestedIndent = (nested[1] ?? '').length;

      if (nestedIndent <= indent) {
        break;
      }

      const child = parseList(lines, index, nestedIndent);
      item.children.push(child.node);
      index = child.next;
    }

    node.items.push(item);
  }

  return { node, next: index };
}

function renderList(node: ListNode): string {
  const tag = node.ordered ? 'ol' : 'ul';
  const items = node.items
    .map((item) => {
      const children = item.children.map(renderList).join('');
      return `<li>${renderInline(item.text)}${children}</li>`;
    })
    .join('');

  return `<${tag}>${items}</${tag}>`;
}

export function renderMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const output: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';

    if (line.trim() === '') {
      index += 1;
      continue;
    }

    if (line.startsWith('```')) {
      const language = line.slice(3).trim();
      const body: string[] = [];
      index += 1;

      while (index < lines.length && !(lines[index] ?? '').startsWith('```')) {
        body.push(lines[index] ?? '');
        index += 1;
      }

      // Skip the closing fence even if the file ends without one.
      index += 1;

      const label = language === '' ? '' : ` class="language-${escapeHtml(language)}"`;
      const code = `<pre><code${label}>${escapeHtml(body.join('\n'))}</code></pre>`;

      // A `prompt` block is meant to be pasted into another tool, so it gets a
      // copy button. Everything else stays a plain code block.
      if (language === 'prompt') {
        output.push(
          `<div class="code-block">` +
            `<div class="code-head"><span class="code-label">Prompt for your AI agent</span>` +
            `<button class="code-copy" type="button" data-copy>Copy</button></div>` +
            `${code}</div>`,
        );
        continue;
      }

      output.push(code);
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);

    if (heading) {
      const level = (heading[1] ?? '#').length;
      output.push(`<h${level}>${renderInline(heading[2] ?? '')}</h${level}>`);
      index += 1;
      continue;
    }

    if (/^\s*---+\s*$/.test(line)) {
      output.push('<hr>');
      index += 1;
      continue;
    }

    if (line.startsWith('|')) {
      const rows: string[][] = [];

      while (index < lines.length && (lines[index] ?? '').startsWith('|')) {
        rows.push(splitRow(lines[index] ?? ''));
        index += 1;
      }

      // Row 0 is the header, row 1 is the `| --- |` separator.
      const [header = [], , ...body] = rows;
      const head = header.map((cell) => `<th>${renderInline(cell)}</th>`).join('');
      const bodyRows = body
        .map((row) => `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join('')}</tr>`)
        .join('');

      output.push(
        `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${bodyRows}</tbody></table></div>`,
      );
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const indent = (/^\s*/.exec(line)?.[0] ?? '').length;
      const list = parseList(lines, index, indent);

      output.push(renderList(list.node));
      index = list.next;
      continue;
    }

    const paragraph: string[] = [line.trim()];
    index += 1;

    while (index < lines.length) {
      const next = lines[index] ?? '';

      if (next.trim() === '' || BLOCK_START.test(next)) {
        break;
      }

      paragraph.push(next.trim());
      index += 1;
    }

    output.push(`<p>${renderInline(paragraph.join(' '))}</p>`);
  }

  return output.join('\n');
}

export function renderPage(body: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Commander Auth · User guide</title>
    <link
      rel="icon"
      href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='9' fill='%23070909'/%3E%3Cg transform='translate(-0.703 0.692) scale(0.032432)' fill='none' stroke='%23f5f8f8' stroke-width='26' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M380 340C410 180 620 150 710 290C740 340 750 400 745 450C780 410 845 400 845 445C845 500 780 555 720 570C700 680 620 765 530 780C545 735 515 715 480 730C430 755 360 795 290 780C365 730 385 670 305 655C255 645 215 660 185 680C205 605 260 575 315 555C360 535 360 495 300 485C250 475 230 455 260 430C305 395 365 400 380 340Z'/%3E%3Cellipse cx='535' cy='375' rx='28' ry='42' transform='rotate(-10 535 375)' fill='%23f5f8f8' stroke='none'/%3E%3Cellipse cx='672' cy='352' rx='26' ry='38' transform='rotate(-10 672 352)' fill='%23f5f8f8' stroke='none'/%3E%3Cpath d='M580 412C605 422 632 414 652 396C656 418 636 440 610 440C588 440 575 425 580 412Z' fill='%23f5f8f8' stroke='none'/%3E%3C/g%3E%3C/svg%3E"
    />
    <link
      rel="preload"
      href="/fonts/figtree-latin-var.woff2"
      as="font"
      type="font/woff2"
      crossorigin
    />
    <link rel="stylesheet" href="guide.css" />
  </head>
  <body>
    <header class="doc-top">
      <a class="doc-brand" href="/">
        <svg class="doc-mark" viewBox="145 102 740 740" aria-hidden="true" focusable="false">
          <path
            d="M 380 340C 410 180 620 150 710 290C 740 340 750 400 745 450C 780 410 845 400 845 445C 845 500 780 555 720 570C 700 680 620 765 530 780C 545 735 515 715 480 730C 430 755 360 795 290 780C 365 730 385 670 305 655C 255 645 215 660 185 680C 205 605 260 575 315 555C 360 535 360 495 300 485C 250 475 230 455 260 430C 305 395 365 400 380 340 Z"
            fill="none"
            stroke="currentColor"
            stroke-width="26"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <ellipse cx="535" cy="375" rx="28" ry="42" transform="rotate(-10 535 375)" fill="currentColor" />
          <ellipse cx="672" cy="352" rx="26" ry="38" transform="rotate(-10 672 352)" fill="currentColor" />
          <path
            d="M 580 412C 605 422 632 414 652 396C 656 418 636 440 610 440C 588 440 575 425 580 412 Z"
            fill="currentColor"
          />
        </svg>
        <span class="doc-wordmark">Commander Auth</span>
        <span class="doc-tag">User guide</span>
      </a>
      <a class="doc-back" href="./">Back to console</a>
    </header>
    <main class="doc">
${body}
    </main>
    <footer class="doc-foot">
      <span>Commander Auth · Email OTP as a service</span>
      <a href="./">Console</a>
    </footer>
    <script src="config.js"></script>
    <script src="guide.js" defer></script>
  </body>
</html>
`;
}

export async function buildGuide(): Promise<string> {
  const markdown = await readFile(SOURCE, 'utf8');
  const html = renderPage(renderMarkdown(markdown));
  await writeFile(OUTPUT, html, 'utf8');
  return html;
}

const entry = process.argv[1];

if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  await buildGuide();
  console.log(`wrote ${OUTPUT}`);
}
