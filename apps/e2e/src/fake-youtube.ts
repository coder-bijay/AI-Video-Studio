/**
 * A fake Google OAuth + YouTube Data API on localhost, for the end-to-end test.
 *
 * The API and publishing worker run the real YouTubeAdapter pointed here through
 * YOUTUBE_FAKE_BASE_URL (loopback only, refused in production). It is strict where
 * the real service is: PKCE is checked, the client secret and redirect URI must match,
 * and every API call needs a bearer token this server issued.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeUpload {
  id: string;
  sha256: string;
  bytes: number;
  title: string;
  tags: string[];
  privacyStatus: string;
  /** The bearer token that opened the upload session. */
  accessToken: string;
}

export interface FakeYouTube {
  url: string;
  uploads: FakeUpload[];
  /** Tokens issued, so the test can check none of them leaked into API responses. */
  issuedTokens: string[];
  close(): Promise<void>;
}

const b64url = (b: Buffer) => b.toString('base64url');
const token = (prefix: string) => `${prefix}-${randomBytes(12).toString('hex')}`;

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

function json(res: ServerResponse, status: number, data: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(data));
}

export async function startFakeYouTube(opts: { port?: number; clientId: string; clientSecret: string }): Promise<FakeYouTube> {
  const codes = new Map<string, { challenge: string; redirectUri: string }>();
  const access = new Set<string>();
  const refresh = new Set<string>();
  const sessions = new Map<string, { title: string; tags: string[]; privacyStatus: string; accessToken: string }>();
  const uploads: FakeUpload[] = [];
  const issuedTokens: string[] = [];
  let base = '';

  const bearer = (req: IncomingMessage) => {
    const t = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    return t && access.has(t) ? t : null;
  };
  const issue = () => {
    const a = token('ya29.fake');
    access.add(a);
    issuedTokens.push(a);
    return a;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const u = new URL(req.url ?? '/', base);
    const q = u.searchParams;

    if (req.method === 'GET' && u.pathname === '/o/oauth2/v2/auth') {
      if (q.get('client_id') !== opts.clientId || q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge') || !q.get('state'))
        return json(res, 400, { error: 'invalid_request' });
      const code = token('code');
      codes.set(code, { challenge: q.get('code_challenge')!, redirectUri: q.get('redirect_uri') ?? '' });
      const back = new URL(q.get('redirect_uri') ?? '');
      back.searchParams.set('code', code);
      back.searchParams.set('state', q.get('state')!);
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }

    if (req.method === 'POST' && u.pathname === '/token') {
      const f = new URLSearchParams((await body(req)).toString());
      if (f.get('client_id') !== opts.clientId || f.get('client_secret') !== opts.clientSecret) return json(res, 401, { error: 'invalid_client' });
      if (f.get('grant_type') === 'authorization_code') {
        const c = codes.get(f.get('code') ?? '');
        codes.delete(f.get('code') ?? '');
        if (!c || c.redirectUri !== f.get('redirect_uri')) return json(res, 400, { error: 'invalid_grant' });
        if (
          b64url(
            createHash('sha256')
              .update(f.get('code_verifier') ?? '')
              .digest(),
          ) !== c.challenge
        )
          return json(res, 400, { error: 'invalid_grant', detail: 'PKCE' });
        const r = token('1//fake-refresh');
        refresh.add(r);
        issuedTokens.push(r);
        return json(res, 200, {
          access_token: issue(),
          refresh_token: r,
          expires_in: 3600,
          scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
        });
      }
      if (f.get('grant_type') === 'refresh_token' && refresh.has(f.get('refresh_token') ?? ''))
        return json(res, 200, { access_token: issue(), expires_in: 3600, scope: '' });
      return json(res, 400, { error: 'unsupported_grant_type' });
    }

    // As on Google, the resumable session URL itself authorizes the upload (no bearer).
    if (req.method === 'PUT' && u.pathname.startsWith('/upload/session/')) {
      const s = sessions.get(u.pathname.split('/').pop() ?? '');
      if (!s) return json(res, 404, { error: 'no such upload session' });
      const data = await body(req);
      const id = `vid${randomBytes(4).toString('hex')}`;
      uploads.push({ id, sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length, ...s });
      return json(res, 200, { id });
    }

    const t = bearer(req);
    if (!t) return json(res, 401, { error: { code: 401, message: 'Invalid Credentials' } });

    if (req.method === 'GET' && u.pathname === '/youtube/v3/channels')
      return json(res, 200, { items: [{ id: 'UC-e2e-fake', snippet: { title: 'E2E Fake Channel' } }] });

    if (req.method === 'GET' && u.pathname === '/youtube/v3/search') {
      const needle = q.get('q') ?? '';
      return json(res, 200, { items: uploads.filter((v) => v.tags.some((tag) => tag.includes(needle))).map((v) => ({ id: { videoId: v.id } })) });
    }

    if (req.method === 'POST' && u.pathname === '/upload/youtube/v3/videos') {
      const meta = JSON.parse((await body(req)).toString()) as { snippet: { title: string; tags?: string[] }; status: { privacyStatus: string } };
      const sid = token('session');
      sessions.set(sid, { title: meta.snippet.title, tags: meta.snippet.tags ?? [], privacyStatus: meta.status.privacyStatus, accessToken: t });
      return json(res, 200, {}, { location: `${base}/upload/session/${sid}` });
    }

    if (req.method === 'GET' && u.pathname === '/youtube/v3/videos') {
      const v = uploads.find((x) => x.id === q.get('id'));
      return json(res, 200, { items: v ? [{ id: v.id, status: { uploadStatus: 'processed' } }] : [] });
    }

    return json(res, 404, { error: 'not found' });
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch(() => json(res, 500, { error: 'fake failed' }));
  });
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url: base, uploads, issuedTokens, close: () => new Promise((r) => server.close(() => r())) };
}
