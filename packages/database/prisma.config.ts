import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: '../../prisma/schema.prisma',
  // Sample data is seeded by the API CLI (`pnpm db:seed -- --email ...`), not here.
  migrations: { path: '../../prisma/migrations' },
  datasource: {
    url:
      process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/universal_video',
  },
});
