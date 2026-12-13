import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    env: {
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ??
        'postgres://hicodi:hicodi123@localhost:5432/hicodi_itp_test',
      JWT_SECRET: 'test-secret'
    },
    setupFiles: ['./src/__tests__/setup.ts'],
    include: ['src/__tests__/integration/**/*.integration.test.ts']
  }
})
