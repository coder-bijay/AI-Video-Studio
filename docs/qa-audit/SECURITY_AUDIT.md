# 08 · Security audit

Tested locally with two test accounts (`qa-a`, `qa-b`) and test data only. On live, only
non-destructive checks were made (public headers, CSRF, CORS, the owner's own data read in their
browser). No attack traffic was sent to production.

## Results

| ID     | Check                                                                         | Result            | Evidence                                                                                         |
| ------ | ----------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------ |
| SEC-A1 | Every API route needs a session (except health, CSRF, login, signed files)    | PASS              | AUTH-01 (401), API e2e `security-sweep` walks every route                                        |
| SEC-A2 | CSRF double-submit on every mutating request, including login                 | PASS (local+live) | AUTH-02: 403 `CSRF_INVALID`; live login without token → `CSRF_INVALID`                           |
| SEC-A3 | Cookies `HttpOnly`, `SameSite=Lax`, `Secure` + `__Host-` on HTTPS             | PASS              | AUTH-05                                                                                          |
| SEC-A4 | Expired / forged access token refused; session checked on every request       | PASS              | AUTH-07                                                                                          |
| SEC-A5 | Logout revokes server-side; old cookies useless                               | PASS              | AUTH-08                                                                                          |
| SEC-A6 | Refresh-token replay detection                                                | PASS              | AUTH-10: replay after the 10 s grace → 401 and the real session is revoked                       |
| SEC-A7 | Login brute force                                                             | PASS              | AUTH-15: 429 after 10 attempts a minute per IP; same message for unknown e-mail and bad password |
| SEC-B1 | Cross-user access to projects, items, assets, jobs, videos, scripts, progress | PASS              | ISO-01: 12 routes → 404 for the other user; ISO-04                                               |
| SEC-B2 | Cross-user data in lists and dashboard                                        | PASS              | ISO-02                                                                                           |
| SEC-B3 | Using another user's asset in your own brief                                  | PASS              | ISO-03: 400                                                                                      |
| SEC-B4 | Signed file links: altered token                                              | PASS              | ISO-05: 403                                                                                      |
| SEC-B5 | Admin-only platform keys                                                      | PASS              | SEC-06: 403 for a non-admin; dead letters are filtered to the caller's own jobs (code review)    |
| SEC-C1 | Upload type allowlist (no SVG/GIF/HTML), magic bytes, declared size           | PASS              | UP-02..04                                                                                        |
| SEC-C2 | Path characters in file names                                                 | PASS              | UP-03: `../../etc/passwd` → 400; storage keys are generated, never from the name                 |
| SEC-D1 | Stored XSS (`<img src=x onerror=alert(1)>` as a project name)                 | PASS              | SEC-01 + UI pass: shown as text, no dialog fired; no `dangerouslySetInnerHTML` in the web app    |
| SEC-D2 | SQL injection strings in search                                               | PASS              | SEC-02: 200, no rows, no error; Prisma parameterises all queries                                 |
| SEC-D3 | Mass assignment (`ownerId`, `status` in bodies)                               | PASS              | SEC-05: never applied (projects drop unknown fields, content items refuse them)                  |
| SEC-D4 | Malformed JSON / bad ids give 400/404, never 500, no stack traces             | PASS              | SEC-07, SEC-08                                                                                   |
| SEC-D5 | Prompt injection in the idea                                                  | PASS              | AUTO-E11, edge cases: treated as content, nothing leaked                                         |
| SEC-E1 | API security headers (helmet: CSP, nosniff, frame options, HSTS, CORP/COOP)   | PASS (local+live) | SEC-03; live `GET /api/v1/health` headers                                                        |
| SEC-E2 | Web page security headers                                                     | FAIL → fixed      | BUG-09: live `/login` had HSTS only; now `X-Frame-Options: DENY`, `frame-ancestors 'none'`, etc. |
| SEC-E3 | CORS                                                                          | PASS (local+live) | Foreign origin not reflected; live allows only the Vercel origin                                 |
| SEC-F1 | Secrets in the repository                                                     | PASS              | Only placeholders in `.env.example`; `.env` ignored; gitleaks config in CI                       |
| SEC-F2 | Secrets in API responses                                                      | PASS              | Voices list and app-credential views return no keys (API e2e); job errors are user-safe messages |
| SEC-F3 | Mock providers in production                                                  | PASS              | Config refuses `mock` social mode and the mock writer when `NODE_ENV=production`                 |
| SEC-F4 | Sensitive data in logs                                                        | PASS (review)     | Config errors name variables, never values (unit test); pino logs have no tokens or passwords    |
| SEC-G1 | Rate limiting beyond login                                                    | PASS              | Live headers show a global limit (`x-ratelimit-limit: 300`/min)                                  |

## Risks to know (not defects)

| ID     | Severity   | Risk                                                                                                                                                                                              | Suggestion                                                                |
| ------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| RISK-1 | Low        | File links are bearer URLs: anyone holding one can play or download the file for about an hour without signing in. The token's payload shows the storage key, which contains the owner's user id. | Acceptable for `<video>` playback; avoid pasting links into public places |
| RISK-2 | Medium     | No self-service password reset: a forgotten password needs server access (`ADMIN_RESET_PASSWORD` on Render).                                                                                      | Add reset by e-mail when there is more than one user                      |
| RISK-3 | High (ops) | Render deletes the free Postgres 30 days after creation, taking the encrypted OAuth tokens, users and every file kept in it.                                                                      | Upgrade or back up before then                                            |
| RISK-4 | Low        | `POST /projects` ignores unknown fields instead of refusing them (safe today; easy to miss a typo in a client).                                                                                   | Make the schema strict when convenient                                    |

Security tests not performed: dependency CVE scan (CI runs it in `security.yml`), penetration testing
of the Render/Vercel platforms, and anything requiring a second live account (live isolation:
BLOCKED; there is no sign-up).
