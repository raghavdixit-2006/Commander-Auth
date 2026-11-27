import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Integration suites need Docker and are run explicitly via
    // `pnpm test:integration`. Keeping them out of the default run avoids
    // paying the Testcontainers import cost on every unit-test pass.
    exclude: ['**/node_modules/**', '**/*.integration.test.ts'],
  },
});
