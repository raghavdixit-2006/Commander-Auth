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

  it('gives the AI prompt a copy button that loads an external script', async () => {
    const html = await read('public/dashboard/guide.html');
    const script = await read('public/dashboard/guide.js');

    expect(html).toContain('<div class="code-block">');
    expect(html).toContain('data-copy');
    expect(html).toContain('Prompt for your AI agent');
    expect(html).toContain('<script src="guide.js" defer></script>');
    expect(script).toContain('navigator.clipboard');
  });

  it('ships the integration recipes linked from the guide', async () => {
    const markdown = await read('docs/user-guide.md');
    const integration = await read('docs/integration.md');

    expect(markdown).toContain('docs/integration.md');
    expect(integration).toContain('## Express (Node.js)');
    expect(integration).toContain('## Next.js App Router');
    expect(integration).toContain('## FastAPI (Python)');
  });

  it('ships a valid Postman collection for the OTP flow', async () => {
    const raw = await read('docs/postman/commander-auth.postman_collection.json');
    const collection = JSON.parse(raw) as {
      variable: Array<{ key: string }>;
      item: Array<{ name: string }>;
    };

    expect(collection.variable.map((entry) => entry.key)).toEqual(
      expect.arrayContaining(['baseUrl', 'apiKey', 'email', 'verificationId', 'code']),
    );
    expect(collection.item.map((entry) => entry.name)).toEqual(
      expect.arrayContaining(['1. Generate OTP', '2. Get latest code (Mailpit)', '3. Verify OTP']),
    );
  });
});
