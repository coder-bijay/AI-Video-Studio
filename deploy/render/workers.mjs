// Free plan: the four workers share one Node.js process to save memory (each still has its own
// queue, concurrency and health port). They are deployed as one bundle (deploy/render/workers),
// so they also share one copy of every library. The process exits once all of them have stopped.
//
// A worker whose settings are missing (no AI key, no file storage yet) is left off instead of
// stopping the whole service: sign-in and the rest of the app keep working, the API refuses the
// jobs that worker would run with a clear message, and a redeploy after adding the keys starts it.
const root = process.env.APP_ROOT ?? '/srv';
const off = [];
for (const w of ['content-worker', 'verification-worker', 'video-worker', 'publishing-worker']) {
  try {
    await import(`${root}/workers/node_modules/@uvs/${w}/dist/main.js`);
  } catch (err) {
    if (err?.name !== 'ConfigError') throw err;
    off.push(w);
    console.error(`${w} is off until its settings are added:\n${err.message}`);
  }
}
// With every worker off nothing keeps the process alive, and its exit would restart the service.
if (off.length === 4) setInterval(() => {}, 1 << 30);

// Render's free service sleeps after 15 minutes without a visit, which stops a render half way and
// the planned daily videos. GitHub runs the keep-warm workflow only every few hours, so the service
// also visits its own public address. Set KEEP_WARM=false to let it sleep.
const self = process.env.RENDER_EXTERNAL_URL;
if (self && process.env.KEEP_WARM !== 'false')
  setInterval(() => {
    fetch(`${self}/api/v1/health`, { signal: AbortSignal.timeout(30_000) })
      .then((r) => r.body?.cancel())
      .catch((err) => console.error(`keep-warm visit failed: ${err.message}`));
  }, 10 * 60_000).unref();
