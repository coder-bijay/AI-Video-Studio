// Free plan: the four workers share one Node.js process to save memory (each still has its own
// queue, concurrency and health port). The process exits once all of them have stopped.
const root = process.env.APP_ROOT ?? '/srv';
for (const w of ['content-worker', 'verification-worker', 'video-worker', 'publishing-worker']) {
  await import(`${root}/${w}/dist/main.js`);
}
