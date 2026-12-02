import { cp, mkdir, writeFile } from 'node:fs/promises';

// Vercel runs this before serving the static files. The console itself stays
// unbundled; this copies the five static assets and writes the one value that
// depends on the deployment.
const out = 'dist';
const base = (process.env.OTPAAS_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

if (!base) {
  console.warn('OTPAAS_API_BASE_URL is not set; the console will call its own origin.');
}

await mkdir(out, { recursive: true });
await Promise.all([
  cp('index.html', `${out}/index.html`),
  cp('app.css', `${out}/app.css`),
  cp('app.js', `${out}/app.js`),
  cp('guide.html', `${out}/guide.html`),
  cp('guide.css', `${out}/guide.css`),
  cp('guide.js', `${out}/guide.js`),
]);
await writeFile(`${out}/config.js`, `window.OTPAAS_API_BASE = ${JSON.stringify(base)};\n`);
