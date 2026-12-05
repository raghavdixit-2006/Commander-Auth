import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const backendUrl = process.env.BACKEND_URL ?? 'http://localhost:8080';

/**
 * The built site is a multi-page app: each HTML entry is a separate Vite input.
 * During development Vite serves those files at their on-disk paths, so this
 * middleware maps the public clean paths onto them. Production uses the Node
 * server's route table instead.
 */
function cleanPaths(): Plugin {
  const entries: Record<string, string> = {
    '/': '/index.html',
    '/login': '/index.html',
    '/signup': '/index.html',
    '/privacy': '/index.html',
    '/terms': '/index.html',
    '/dashboard': '/dashboard/index.html',
    '/dashboard/': '/dashboard/index.html',
    '/dashboard/guide': '/dashboard/guide/index.html',
  };

  return {
    name: 'commander-auth-clean-paths',
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        const url = request.url ?? '/';
        const queryIndex = url.indexOf('?');
        const path = queryIndex === -1 ? url : url.slice(0, queryIndex);
        const search = queryIndex === -1 ? '' : url.slice(queryIndex);
        const entry = entries[path];

        if (entry !== undefined) {
          request.url = `${entry}${search}`;
        }

        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), cleanPaths()],
  build: {
    outDir: 'dist',
    // The content security policy has no `data:` in `font-src` or `img-src`.
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        site: fileURLToPath(new URL('./index.html', import.meta.url)),
        console: fileURLToPath(new URL('./dashboard/index.html', import.meta.url)),
        guide: fileURLToPath(new URL('./dashboard/guide/index.html', import.meta.url)),
      },
    },
  },
  server: {
    proxy: {
      '/v1': backendUrl,
      '/docs': backendUrl,
    },
  },
});
