import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertPublicUrl, canonicalUrl, dedupeSources, figuresIn, guardSupport, isPrivateAddress, missingFigures, rankSources, safeFetch } from './index';

test('private addresses are detected', () => {
  // Includes forms the old hand-written check missed: multicast, reserved, hex IPv4-mapped, NAT64.
  for (const ip of [
    '10.0.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.5.4',
    '192.168.1.1',
    '::1',
    'fd00::1',
    '::ffff:10.0.0.1',
    '224.0.0.1',
    '240.0.0.1',
    '::ffff:7f00:1',
    '64:ff9b::a00:1',
    '198.18.0.1',
  ]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('SSRF guard blocks private hosts and non-http schemes', async () => {
  const pub = async () => ['93.184.216.34'];
  const priv = async () => ['10.1.2.3'];
  await assert.rejects(assertPublicUrl('file:///etc/passwd', pub));
  await assert.rejects(assertPublicUrl('http://169.254.169.254/latest', pub));
  await assert.rejects(assertPublicUrl('http://localhost:4000', pub));
  await assert.rejects(assertPublicUrl('https://evil.example.com', priv));
  assert.equal((await assertPublicUrl('https://example.com/a', pub)).hostname, 'example.com');
});

test('canonical URLs dedupe tracking variants', () => {
  assert.equal(canonicalUrl('https://www.Example.com/a/?utm_source=x#top'), canonicalUrl('https://example.com/a'));
  assert.equal(dedupeSources([{ url: 'https://a.org/x?gclid=1' }, { url: 'https://a.org/x' }]).length, 1);
});

test('sources rank by category preference', () => {
  const ranked = rankSources([{ type: 'BLOG' as const }, { type: 'PEER_REVIEWED' as const }], 'SCIENCE_TECHNOLOGY');
  assert.equal(ranked[0]?.type, 'PEER_REVIEWED');
});

test('page retrieval refuses private targets before any request', async () => {
  for (const u of ['http://127.0.0.1:4000/api/v1/ops/metrics', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'gopher://example.com/'])
    await assert.rejects(safeFetch(u), u);
});

test('creator platforms are recognised, including subdomains, and nothing else', async () => {
  const { isCreatorPlatformUrl } = await import('./index');
  for (const u of [
    'https://www.youtube.com/watch?v=1',
    'https://youtu.be/1',
    'https://m.tiktok.com/@a/video/1',
    'https://www.instagram.com/reel/x',
    'https://vm.tiktok.com/x',
  ])
    assert.equal(isCreatorPlatformUrl(u), true, u);
  for (const u of ['https://en.wikipedia.org/wiki/Owl', 'https://notyoutube.com/x', 'not a url']) assert.equal(isCreatorPlatformUrl(u), false, u);
});

test('copied passages: ten words in a row from a source are found and merged; rewording is not flagged', async () => {
  const { copiedPassages, passageHashes } = await import('./index');
  const source = 'The lion is a large cat of the genus Panthera, native to Africa and India. It has a muscular, broad-chested body.';
  const hashes = new Set(passageHashes(source));
  const copied = copiedPassages('Did you know? The lion is a large cat of the genus Panthera, native to Africa and India!', hashes);
  assert.deepEqual(copied, ['the lion is a large cat of the genus panthera native to africa and india']);
  assert.deepEqual(copiedPassages('Lions are big cats that live in Africa and a small part of India.', hashes), []);
  assert.deepEqual(copiedPassages('short', hashes), []);
});

test('a claim gets the part of the page about it, not the menus at the top', async () => {
  const { relevantExcerpt } = await import('./index');
  const menu = 'Home About Contact Official websites use .gov Secure websites use HTTPS. '.repeat(80);
  const body = 'Rain erodes rocks on land and rivers carry the dissolved minerals and salts into the ocean. ';
  const tail = 'Related pages and footer links. '.repeat(60);
  const page = menu + body + tail;
  assert.ok(page.indexOf(body) > 4000, 'the article starts after the first 4000 characters');
  const ex = relevantExcerpt(page, 'Rivers and streams carry the dissolved minerals and salts into the ocean.', 4000);
  assert.ok(ex.length <= 4000);
  assert.match(ex, /rivers carry the dissolved minerals/);
  assert.equal(relevantExcerpt('short page', 'anything'), 'short page', 'short text is passed whole');
  assert.equal(relevantExcerpt(menu, 'Volcanoes erupt', 300), menu.slice(0, 300), 'nothing matches: the start');
  const ne = 'मेनु '.repeat(2000) + 'नदीहरूले नुन समुद्रमा पुर्‍याउँछन्। ' + 'अन्त '.repeat(500);
  assert.match(relevantExcerpt(ne, 'नदीहरूले नुन समुद्रमा पुर्‍याउँछन्', 1000), /नदीहरूले नुन/, 'works in Nepali too');
});

test('figuresIn normalises the way figures are written', () => {
  assert.deepEqual(figuresIn('NPR 8,09,900 and 809,900; 249.07 cc; 14.5 L; 320mm; 6-speed; 31.0 PS'), ['809900', '249.07', '14.5', '320', '6', '31']);
});

test('every figure must be on the page: a shared model number is not enough', () => {
  const page = 'KTM 250 Adventure specifications. Engine 249.07 cc. Max power 31 PS. Torque 25 Nm. Price NPR 8,09,900.';
  const subject = 'KTM 250 Adventure';
  assert.deepEqual(missingFigures('KTM 250 Adventure makes 31 PS', page, subject), []);
  assert.deepEqual(missingFigures('KTM 250 Adventure makes 35 PS', page, subject), ['35'], '250 is shared, 35 is not');
  assert.deepEqual(missingFigures('The KTM 250 Adventure costs NPR 809,900', page, subject), []);
  assert.deepEqual(guardSupport('SUPPORTS', 'KTM 250 Adventure makes 35 PS', page, subject), { relation: 'CONTEXT', missing: ['35'] });
  assert.deepEqual(guardSupport('SUPPORTS', 'KTM 250 Adventure makes 31 PS', page, subject), { relation: 'SUPPORTS', missing: [] });
  assert.deepEqual(
    guardSupport('CONTRADICTS', 'KTM 250 Adventure makes 35 PS', page, subject),
    { relation: 'CONTRADICTS', missing: [] },
    'only support is guarded',
  );
  assert.deepEqual(
    guardSupport('SUPPORTS', 'Lions live in prides', 'Lions live in groups called prides.'),
    { relation: 'SUPPORTS', missing: [] },
    'no figures, nothing to check',
  );
});
