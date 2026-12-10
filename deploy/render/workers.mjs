// Free plan: the four workers share one Node.js process to save memory (each still has its own
// queue, concurrency and health port). They are deployed as one bundle (deploy/render/workers),
// so they also share one copy of every library. The process exits once all of them have stopped.
const root = process.env.APP_ROOT ?? '/srv';
for (const w of ['content-worker', 'verification-worker', 'video-worker', 'publishing-worker']) {
  await import(`${root}/workers/node_modules/@uvs/${w}/dist/main.js`);
}
