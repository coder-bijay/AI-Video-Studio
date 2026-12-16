import type { NextConfig } from 'next';

/** Server-side only: where the web server forwards /api/v1. Never exposed to the browser. */
const rawApiUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
// Render's private network gives `host:port` without a scheme.
const apiInternalUrl = /^https?:\/\//.test(rawApiUrl) ? rawApiUrl : `http://${rawApiUrl}`;

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  // Same-origin API: the browser talks to /api/v1 on the web origin, so auth cookies are
  // first-party and SameSite=Lax/__Host- work without cross-origin CORS.
  // The pages had no anti-framing or MIME-sniffing headers (only Vercel's HSTS), so the sign-in
  // page could be framed by another site (clickjacking). The API sets its own (helmet).
  async headers() {
    return [
      {
        source: '/((?!api/).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${apiInternalUrl}/api/v1/:path*` }];
  },
};

export default config;
