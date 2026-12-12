import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { PIPER_NE_SCRIPT } from './natural-voice.js';

const hasPython = (() => {
  try {
    execFileSync('python3', ['--version']);
    return true;
  } catch {
    return false;
  }
})();

// Nasal vowels may come precomposed (ã) or as a letter and a tilde; compare them the same way.
const g2p = (text: string) =>
  execFileSync('python3', [PIPER_NE_SCRIPT, '--g2p', text], { encoding: 'utf8' })
    .trim()
    .normalize('NFD');
const nfd = (s: string) => s.normalize('NFD');

describe.skipIf(!hasPython)('Nepali pronunciation for the natural voice', () => {
  it('drops the final vowel of a plain word, but keeps it after a cluster, छ and य', () => {
    expect(g2p('कुकुर')).toBe(nfd('kˈukuɾ'));
    expect(g2p('बाघ')).toBe(nfd('bˈaːɡʰ'));
    expect(g2p('गर्छ')).toBe(nfd('ɡˈʌɾcʰə'));
    expect(g2p('फुरुक्क')).toBe(nfd('pʰˈuɾukkə'));
    expect(g2p('हल्लाउँछ')).toBe(nfd('hˈʌllaːũcʰə'));
    expect(g2p('राष्ट्रिय')).toBe(nfd('ɾˈaːsʈɾijə'));
  });
  it('keeps one-syllable words whole and joins case endings to the stem', () => {
    expect(g2p('र')).toBe(nfd('ɾˈʌ'));
    expect(g2p('हिमालमा')).toBe(nfd('hˈimaːlmaː'));
    expect(g2p('जनावरलाई')).toBe(nfd('ɟˈʌnaːwəɾlaːiː'));
    expect(g2p('चारवटा')).toBe(nfd('cˈaːɾwəʈaː'));
    expect(g2p('चितवनमा')).toBe(nfd('cˈitwənmaː'));
  });
  it('reads conjuncts, nasals and punctuation', () => {
    expect(g2p('प्यारो')).toBe(nfd('pjˈaːɾoː'));
    expect(g2p('आँखा')).toBe(nfd('ˈãkʰaː'));
    expect(g2p('गैंडा')).toBe(nfd('ɡˈʌɪɳɖaː'));
    expect(g2p('सानो कुकुर, प्यारो कुकुर।')).toBe(nfd('sˈaːnoː kˈukuɾ, pjˈaːɾoː kˈukuɾ.'));
  });
});

describe.skipIf(!hasPython)('recorded takes', () => {
  const key = (text: string) =>
    execFileSync('python3', [PIPER_NE_SCRIPT, '--take-key', text], { encoding: 'utf8' }).trim();

  it('names a take by its line, ignoring outer spaces and Unicode form', () => {
    const k = key('सानो कुकुर, प्यारो कुकुर,');
    expect(k).toMatch(/^[0-9a-f]{16}$/);
    expect(key('  सानो कुकुर, प्यारो कुकुर, ')).toBe(k);
    expect(key('सानो कुकुर, प्यारो कुकुर,'.normalize('NFD'))).toBe(k);
    expect(key('सानो कुकुर।')).not.toBe(k);
  });
});
