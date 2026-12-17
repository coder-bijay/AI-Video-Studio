import { createLlmAdapter } from '@uvs/ai-core';
import { createPrismaClient, markDeadLetterFailed } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import { QUEUE_NAMES, startWorkerRuntime } from '@uvs/queue';
import {
  BraveSearchAdapter,
  CombinedSearchAdapter,
  safeFetch,
  type SearchAdapter,
  WikipediaSearchAdapter,
} from '@uvs/research-core';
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
// Each AI try is logged with its time, so a slow or used-up provider shows (QA: a 97 s script).
const llm = createLlmAdapter(config, (a) => {
  if (a.ok) logger.info({ provider: a.provider, model: a.model, ms: a.ms }, 'AI answered');
  else
    logger.warn(
      { provider: a.provider, model: a.model, ms: a.ms, status: a.status, benchedMs: a.benchedMs },
      `AI try failed: ${a.error ?? 'error'}`,
    );
});
logger.info({ provider: llm.provider, model: llm.model }, 'AI provider configured');
// Web search finds news, reviews and maker pages; Wikipedia alone misses anything recent or local.
const searchers: SearchAdapter[] = [
  ...(config.BRAVE_SEARCH_API_KEY ? [new BraveSearchAdapter(config.BRAVE_SEARCH_API_KEY)] : []),
  new WikipediaSearchAdapter(),
];
const search = searchers.length > 1 ? new CombinedSearchAdapter(searchers) : searchers[0];
if (!config.BRAVE_SEARCH_API_KEY)
  logger.warn('BRAVE_SEARCH_API_KEY is not set: research searches Wikipedia only');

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
      search: search ?? new WikipediaSearchAdapter(),
      fetchPage: (url) =>
        safeFetch(url, {
          timeoutMs: config.RESEARCH_FETCH_TIMEOUT_MS,
          maxBytes: config.RESEARCH_MAX_PAGE_BYTES,
        }),
    }),
  },
});
