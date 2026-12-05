/** Must be the first import in main.ts so instrumentation hooks load before http/express/Prisma/ioredis. */
import { loadRootEnv } from '@avs/config';
import { startTracing } from '@avs/tracing';

// The root .env first: tracing and everything after it read their settings from the environment.
loadRootEnv();

startTracing('avs-verification-worker');
