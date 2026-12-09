import { createLlmAdapter } from '@uvs/ai-core';
import { createPrismaClient, markDeadLetterFailed } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import { QUEUE_NAMES, startWorkerRuntime } from '@uvs/queue';
import { safeFetch, WikipediaSearchAdapter } from '@uvs/research-core';
import { CONTENT_JOBS } from '@uvs/validation';
import { loadWorkerConfig } from './config.js';
import { ping } from './handlers/ping.js';
import { createResearchHandler } from './handlers/research.js';
import { createScriptHandler } from './handlers/script.js';
import { createUnderstandHandler } from './handlers/understand.js';

const config = loadWorkerConfig();
const logger = createLogger({
  service: 'content-worker',
  level: config.LOG_LEVEL,
  pretty: config.NODE_ENV === 'development',
});
const prisma = createPrismaClient(config.DATABASE_URL);
const llm = createLlmAdapter(config);
logger.info({ provider: llm.provider, model: llm.model }, 'AI provider configured');

// The runtime handles SIGTERM/SIGINT: in-flight jobs finish, then the process exits.
startWorkerRuntime({
  queue: QUEUE_NAMES.content,
  redisUrl: config.REDIS_URL,
  concurrency: config.CONTENT_WORKER_CONCURRENCY,
  logger,
  healthPort: config.HEALTH_PORT ?? 4101,
  onDeadLetter: async (data) => {
    await markDeadLetterFailed(prisma, data);
  },
  handlers: {
    ping,
    [CONTENT_JOBS.understand]: createUnderstandHandler({ prisma, llm, logger }),
    [CONTENT_JOBS.script]: createScriptHandler({ prisma, llm, logger }),
    // Untrusted URLs only go through safeFetch (SSRF guard, size and time limits).
    [CONTENT_JOBS.research]: createResearchHandler({
      prisma,
      logger,
      search: new WikipediaSearchAdapter(),
      fetchPage: (url) =>
        safeFetch(url, {
          timeoutMs: config.RESEARCH_FETCH_TIMEOUT_MS,
          maxBytes: config.RESEARCH_MAX_PAGE_BYTES,
        }),
    }),
  },
});
