import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      DATABASE_URL:
        process.env.WORKER_TEST_DATABASE_URL ??
        'postgresql://postgres:postgres@localhost:5432/universal_video_worker_test',
    },
    // Own database: the API suite truncates universal_video_test in parallel.
    fileParallelism: false,
  },
});
