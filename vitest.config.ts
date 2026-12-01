import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // The first run of mongodb-memory-server downloads a MongoDB binary
    // (~100 MB, cached afterwards), so hooks get a generous timeout.
    hookTimeout: 120_000,
    testTimeout: 20_000,
  },
});
