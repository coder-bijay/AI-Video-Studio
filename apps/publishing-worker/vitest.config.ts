import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Only sources: dist/ may hold compiled tests from an older or cached build.
    include: ['src/**/*.test.ts'],
    env: {
      DATABASE_URL:
        process.env.PUBLISHING_TEST_DATABASE_URL ??
        'postgresql://postgres:postgres@localhost:5432/universal_video_publishing_test',
    },
    // Own database: other suites truncate their test databases in parallel.
    fileParallelism: false,
  },
});
