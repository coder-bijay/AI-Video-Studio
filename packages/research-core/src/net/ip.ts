import { isIP } from 'node:net';

const v4ToInt = (ip: string) => ip.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
const inV4 = (ip: string, cidr: string) => {
  const [base = '', bits = '32'] = cidr.split('/');
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (v4ToInt(ip) & mask) === (v4ToInt(base) & mask);
};

/** Non-public IPv4 ranges: private, loopback, link-local (incl. cloud metadata), CGNAT, reserved. */
const BLOCKED_V4 = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
];

/** True only for globally routable unicast addresses. Anything unparseable is treated as unsafe. */
export function isPublicIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !BLOCKED_V4.some((c) => inV4(ip, c));
  if (v !== 6) return false;
  const a = ip.toLowerCase();
  // IPv4-mapped / translated forms carry an IPv4 address that must itself be public.
  const mapped = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped?.[1]) return isPublicIp(mapped[1]);
  if (a === '::' || a === '::1') return false;
  const first = parseInt(a.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  if (a.startsWith('2001:db8:') || a.startsWith('2001:0db8:')) return false; // documentation
  if (a.startsWith('::ffff:') || a.startsWith('::')) return false; // other embedded/compat forms
  return true;
}
