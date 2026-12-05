/** @type {import('next').NextConfig} */
const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

export default {
  output: 'standalone',
  // Dev-only badge: keep it off the sidebar profile in the bottom-left corner.
  devIndicators: { position: 'bottom-right' },
  transpilePackages: ['@avs/api-client', '@avs/shared-types', '@avs/validation'],
  // Same-origin API: cookies stay first-party and SameSite=strict works.
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API}/api/v1/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};
