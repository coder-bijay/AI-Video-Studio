/** Must be the first import in main.ts so instrumentation hooks load before http/express/Prisma/ioredis. */
import { startTracing } from '@avs/tracing';

startTracing('avs-verification-worker');
