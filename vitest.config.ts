import { configDefaults, defineConfig } from 'vitest/config'

// Tests run in Node. The database tests start Postgres in-process (PGlite),
// which takes a few seconds, hence the generous timeouts. Everything here is
// offline; the tests that need the network live in vitest.remote.config.ts.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'tests/remote/**'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
})
