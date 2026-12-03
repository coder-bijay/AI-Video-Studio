import type { NextConfig } from 'next';

/** Server-side only: where the web server forwards /api/v1. Never exposed to the browser. */
const apiInternalUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  // Same-origin API: the browser talks to /api/v1 on the web origin, so auth cookies are
  // first-party and SameSite=Lax/__Host- work without cross-origin CORS.
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${apiInternalUrl}/api/v1/:path*` }];
  },
};

export default config;
