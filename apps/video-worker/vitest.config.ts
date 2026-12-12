import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Only sources: dist/ may hold compiled tests from an older or cached build.
    include: ['src/**/*.test.ts'],
    env: {
      DATABASE_URL:
        process.env.VIDEO_TEST_DATABASE_URL ??
        'postgresql://postgres:postgres@localhost:5432/universal_video_video_test',
    },
    // Own database: other suites truncate their test databases in parallel.
    fileParallelism: false,
  },
});
