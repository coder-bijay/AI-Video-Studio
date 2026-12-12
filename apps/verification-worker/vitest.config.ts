import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Only sources: dist/ may hold compiled tests from an older or cached build.
    include: ['src/**/*.test.ts'],
    env: {
      DATABASE_URL:
        process.env.VERIFICATION_TEST_DATABASE_URL ??
        'postgresql://postgres:postgres@localhost:5432/universal_video_verification_test',
    },
    // Own database: the API and content-worker suites truncate theirs in parallel.
    fileParallelism: false,
  },
});
