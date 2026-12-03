import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** `.gitattributes` pins LF, but normalising keeps the check honest on Windows. */
const normalize = (value: string): string => value.replace(/\r\n/g, '\n');

async function read(relative: string): Promise<string> {
  return normalize(await readFile(join(root, relative), 'utf8'));
}

describe('API documentation', () => {
  it('ships the integration recipes', async () => {
    const integration = await read('docs/integration.md');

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
