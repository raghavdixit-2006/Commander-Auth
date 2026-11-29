import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderMarkdown, renderPage } from '../scripts/build-guide.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** `.gitattributes` pins LF, but normalising keeps the check honest on Windows. */
const normalize = (value: string): string => value.replace(/\r\n/g, '\n');

async function read(relative: string): Promise<string> {
  return normalize(await readFile(join(root, relative), 'utf8'));
}

describe('console guide', () => {
  it('matches the committed page built from docs/user-guide.md', async () => {
    const markdown = await read('docs/user-guide.md');
    const committed = await read('public/dashboard/guide.html');

    expect(committed).toBe(renderPage(renderMarkdown(markdown)));
  });

  it('links back to the console and loads the guide stylesheet', async () => {
    const html = await read('public/dashboard/guide.html');

    expect(html).toContain('<link rel="stylesheet" href="guide.css" />');
    expect(html).toContain('<a class="doc-back" href="./">Back to console</a>');
  });

  it('is linked from the console sidebar and the sign-in screen', async () => {
    const html = await read('public/dashboard/index.html');

    expect(html).toContain('<a href="guide">Guide</a>');
    expect(html).toContain('<a href="guide">Read the user guide</a>');
  });
});
