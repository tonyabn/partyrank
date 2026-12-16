import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

// The black-box tests against the hosted TEST project. They need the network,
// so they are kept out of `npm test` and run with `npm run test:remote`.
//
// Only variables that start with VITE_ are read from .env.local: the public
// address and the publishable key. The database connection string in the same
// file is deliberately not loaded here.
export default defineConfig(({ mode }) => ({
  test: {
    include: ['tests/remote/**/*.test.ts'],
    environment: 'node',
    env: loadEnv(mode, process.cwd(), 'VITE_'),
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
}))
