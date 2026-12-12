#!/usr/bin/env python3
"""A natural, free, offline Nepali voice for song mode: Piper (neural TTS, MIT) with the open
ne_NP "google" voice (trained on OpenSLR 43, CC BY-SA 4.0), driven by our own Nepali
pronunciation rules instead of espeak-ng's, which add a wrong final vowel to words like कुकुर
("kukurə") and double consonants in words like प्यारो.

Reads one JSON job per line on stdin and writes one JSON result per line on stdout:
  {"text": "...", "out": "/abs/file.wav", "speaker": 3, "lengthScale": 1.05}
  -> {"out": "...", "sampleRate": 22050, "duration": 1.9, "words": [[start, end], ...]}
`words` gives each word's estimated time in the audio (by its phonemes, snapped to the quiet
gaps between words), so a sung line can be fitted to the beat word by word.

Usage: piper_ne.py <model.onnx>        (jobs on stdin)
       piper_ne.py --g2p "<text>"      (print the phonemes)
"""
import json
import re
import sys
import wave

CONS = {
    'क': 'k', 'ख': 'kʰ', 'ग': 'ɡ', 'घ': 'ɡʰ', 'ङ': 'ŋ',
    'च': 'c', 'छ': 'cʰ', 'ज': 'ɟ', 'झ': 'ɟʰ', 'ञ': 'ɲ',
    'ट': 'ʈ', 'ठ': 'ʈʰ', 'ड': 'ɖ', 'ढ': 'ɖʰ', 'ण': 'n',
    'त': 't', 'थ': 'tʰ', 'द': 'd', 'ध': 'dʰ', 'न': 'n',
    'प': 'p', 'फ': 'pʰ', 'ब': 'b', 'भ': 'bʰ', 'म': 'm',
    'य': 'j', 'र': 'ɾ', 'ल': 'l', 'व': 'w',
    'श': 's', 'ष': 's', 'स': 's', 'ह': 'h',
    'ड़': 'ɽ', 'ढ़': 'ɽʰ',
}
# Homorganic nasal for anusvara before a consonant.
NASAL_FOR = {'k': 'ŋ', 'ɡ': 'ŋ', 'c': 'ɲ', 'ɟ': 'ɲ', 'ʈ': 'ɳ', 'ɖ': 'ɳ', 't': 'n', 'd': 'n',
             'p': 'm', 'b': 'm'}
VOWELS = {'अ': '', 'आ': 'aː', 'इ': 'i', 'ई': 'iː', 'उ': 'u', 'ऊ': 'uː', 'ऋ': 'ɾi',
          'ए': 'eː', 'ऐ': 'ʌɪ', 'ओ': 'oː', 'औ': 'ʌʊ'}
MATRA = {'ा': 'aː', 'ि': 'i', 'ी': 'iː', 'ु': 'u', 'ू': 'uː', 'ृ': 'ɾi', 'े': 'eː', 'ै': 'ʌɪ',
         'ो': 'oː', 'ौ': 'ʌʊ'}
VIRAMA, CHANDRA, ANUSVARA, NUKTA, VISARGA = '्', 'ँ', 'ं', '़', 'ः'
PUNCT = {',': ',', '।': '.', '॥': '.', '॥': '.', '.': '.', '!': '!', '?': '?', ';': ';', ':': ','}


def _akshara(word):
    """Split a word into units: (consonant cluster phonemes, vowel or None, nasal mark)."""
    word = word.replace('क्ष', 'X1').replace('ज्ञ', 'X2')
    i, units = 0, []
    n = len(word)
    while i < n:
        ch = word[i]
        if ch in ('X',):
            cons = [('cʰ', 'j')] if word[i + 1] == '1' else [('ɡ', 'j')]
            cons = list(cons[0])
            i += 2
            vowel, i = _vowel_after(word, i)
            nas, i = _nasal(word, i)
            units.append({'c': cons, 'v': vowel, 'n': nas, 'virama': vowel == '-'})
            continue
        if ch in VOWELS:
            i += 1
            nas, i = _nasal(word, i)
            units.append({'c': [], 'v': VOWELS[ch], 'n': nas, 'virama': False})
            continue
        if ch in CONS or (i + 1 < n and ch + word[i + 1] in CONS):
            cons = []
            while i < n:
                key = word[i:i + 2] if word[i:i + 2] in CONS else word[i]
                if key not in CONS:
                    break
                cons.append(CONS[key])
                i += len(key)
                if i < n and word[i] == NUKTA:
                    i += 1
                if i < n and word[i] == VIRAMA and i + 1 < n and (word[i + 1] in CONS or word[i + 1] == 'X'):
                    i += 1  # conjunct: keep collecting
                    if word[i] == 'X':
                        break
                    continue
                break
            vowel, i = _vowel_after(word, i)
            nas, i = _nasal(word, i)
            units.append({'c': cons, 'v': vowel, 'n': nas, 'virama': vowel == '-'})
            continue
        i += 1  # anything else (ZWJ, avagraha, stray marks) is dropped
    return units


def _vowel_after(word, i):
    if i < len(word) and word[i] in MATRA:
        return MATRA[word[i]], i + 1
    if i < len(word) and word[i] == VIRAMA:
        return '-', i + 1
    return None, i  # inherent vowel, decided later


def _nasal(word, i):
    if i < len(word) and word[i] in (CHANDRA, ANUSVARA):
        return word[i], i + 1
    if i < len(word) and word[i] == VISARGA:
        return 'h', i + 1
    return None, i


def word_phonemes(word):
    """Nepali rules for the inherent vowel (अ):
    - kept in a one-syllable word (छ, र, म);
    - dropped after a word's last consonant (कुकुर "kukur", बाघ "bāgh"), unless that consonant
      ends a cluster (गर्छ "garcha", फुरुक्क "phurukka"), or is छ (हल्लाउँछ "hallāũcha") or य
      (राष्ट्रिय "rāṣṭriya");
    - dropped between a vowel and a single consonant that a vowel follows (V C _ C V), checked from
      the right, as when a word takes -मा, -को, -बाट (हिमालमा "himālmā", दूधबाट "dūdhbāṭ").
    """
    units = _akshara(word)
    if not units:
        return []
    last = len(units) - 1
    syllables = sum(1 for u in units if u['v'] != '-')
    # decide every inherent vowel: '' = inherent kept, '-' = dropped
    for k in range(last, -1, -1):
        u = units[k]
        if u['v'] is not None:
            continue
        cons = u['c']
        if k == last:
            keep = (syllables == 1 or len(cons) > 1 or u['n'] is not None
                    or cons[-1:] in (['cʰ'], ['j']))
            u['v'] = '' if keep else '-'
            continue
        prev_vowel = k > 0 and units[k - 1]['v'] != '-' and units[k - 1]['n'] is None
        nxt = units[k + 1]
        if (prev_vowel and len(cons) == 1 and u['n'] is None and len(nxt['c']) == 1
                and nxt['v'] != '-'):
            u['v'] = '-'
        else:
            u['v'] = ''
    out = []
    first_vowel_done = False
    for k, u in enumerate(units):
        v = u['v']
        if v == '':
            v = 'ʌ' if not first_vowel_done else 'ə'
        nas = u['n']
        nxt = units[k + 1]['c'][0] if k + 1 <= last and units[k + 1]['c'] else None
        out += list(u['c'])
        if v != '-':
            if not first_vowel_done:
                out.append('ˈ')
                first_vowel_done = True
            if nas in (CHANDRA, ANUSVARA) and (nas == CHANDRA or nxt is None or nxt not in NASAL_FOR):
                base = v.replace('ː', '')
                out.append(base + '\u0303' if len(base) == 1 else base)
            else:
                out.append(v)
                if nas == ANUSVARA and nxt in NASAL_FOR:
                    out.append(NASAL_FOR[nxt])
            if nas == 'h':
                out.append('h')
    return out


# Case endings and counters said as their own unit after the stem (जनावर+लाई, चार+वटा, शरीर+का).
SUFFIXES = sorted(['हरूले', 'हरूको', 'हरूका', 'हरूलाई', 'हरू', 'लाई', 'बाट', 'सँगै', 'सँग', 'भन्दा', 'वटा',
                   'माथि', 'मा', 'को', 'का', 'की', 'ले'], key=len, reverse=True)


def split_word(word):
    for suf in SUFFIXES:
        if word.endswith(suf) and len(word) - len(suf) >= 2:
            return word[:-len(suf)], suf
    return word, None


def full_word(word):
    stem, suf = split_word(word)
    p = word_phonemes(stem)
    if suf:
        p += [('ə' if x == 'ʌ' else x) for x in word_phonemes(suf) if x != 'ˈ']
    return p


def g2p(text):
    """Phonemes for a line, with word boundaries: returns (phoneme list, [(i0, i1) per word])."""
    text = text.replace('-', ' ').replace('—', ' ').replace('…', ', ').replace('...', ', ')
    phon, spans = [], []
    for tok in re.findall(r'[,\u0964\u0965.!?;:]|[\u0900-\u0963\u0966-\u097F\u200c\u200d]+', text):
        if tok in PUNCT:
            if phon and phon[-1] == ' ':
                phon.pop()
            phon += [PUNCT[tok], ' ']
            continue
        p = full_word(tok)
        if not p:
            continue
        a = len(phon)
        phon += list(''.join(p).replace('ˈ', 'ˈ'))  # split into single code points like espeak
        spans.append((a, len(phon)))
        phon.append(' ')
    while phon and phon[-1] == ' ':
        phon.pop()
    return phon, spans


def _weights(phon):
    """Rough duration weight of each phoneme symbol (vowels and long marks take longer)."""
    w = []
    for p in phon:
        if p in 'aeiouəʌɪʊɛɔ':
            w.append(1.6)
        elif p == 'ː':
            w.append(0.9)
        elif p in 'ˈˌʰ̃':
            w.append(0.0)
        elif p in ',.!?;':
            w.append(2.5)
        elif p == ' ':
            w.append(0.4)
        else:
            w.append(1.0)
    return w


def word_times(audio, sr, phon, spans):
    import numpy as np
    x = audio.astype(np.float32)
    # Trim the model's silence so the phoneme estimate spans only speech.
    env = np.convolve(np.abs(x), np.ones(int(sr * 0.01)) / int(sr * 0.01), mode='same')
    thr = env.max() * 0.04
    voiced = np.nonzero(env > thr)[0]
    s0, s1 = (voiced[0], voiced[-1]) if len(voiced) else (0, len(x) - 1)
    w = np.array(_weights(phon))
    cum = np.concatenate([[0], np.cumsum(w)]) / max(1e-6, w.sum())
    t = lambda idx: (s0 + cum[idx] * (s1 - s0)) / sr  # noqa: E731
    hop = int(sr * 0.005)
    frames = env[::hop]

    def snap(sec, radius=0.07):
        c = int(sec * sr / hop)
        r = int(radius * sr / hop)
        a, b = max(0, c - r), min(len(frames) - 1, c + r)
        if b <= a:
            return sec
        k = a + int(np.argmin(frames[a:b + 1]))
        return k * hop / sr

    out = []
    for i, (a, b) in enumerate(spans):
        start = t(a) if i == 0 else out[-1][1]
        end = t(b)
        if i < len(spans) - 1:
            end = snap((t(b) + t(spans[i + 1][0])) / 2)
            end = max(end, start + 0.05)
        else:
            end = s1 / sr
        out.append([round(float(start), 4), round(float(end), 4)])
    if out:
        out[0][0] = round(float(s0 / sr), 4)
    return out


def take_key(text):
    """File name of a recorded take for a line: sha1 of its NFC text without outer spaces."""
    import hashlib
    import unicodedata
    return hashlib.sha1(unicodedata.normalize('NFC', text.strip()).encode()).hexdigest()[:16]


def recorded_take(folder, text, sr):
    """A recorded or pre-made take of this line (<key>.wav in `folder`) as int16 at `sr`, or None."""
    import os
    import subprocess
    import numpy as np
    f = os.path.join(folder, take_key(text) + '.wav')
    if not os.path.exists(f):
        return None
    raw = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', f, '-ac', '1', '-ar', str(sr), '-f', 's16le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.int16).copy()


def main():
    if sys.argv[1] == '--take-key':
        print(take_key(sys.argv[2]))
        return
    if sys.argv[1] == '--g2p':
        phon, _ = g2p(sys.argv[2])
        print(''.join(phon))
        return
    import numpy as np
    from piper import PiperVoice, SynthesisConfig

    voice = PiperVoice.load(sys.argv[1])
    takes = sys.argv[2] if len(sys.argv) > 2 else None
    for raw in sys.stdin:
        if not raw.strip():
            continue
        job = json.loads(raw)
        phon, spans = g2p(job['text'])
        take = recorded_take(takes, job['text'], voice.config.sample_rate) if takes else None
        if take is not None:
            pcm, sr = take, voice.config.sample_rate
            with wave.open(job['out'], 'wb') as f:
                f.setnchannels(1)
                f.setsampwidth(2)
                f.setframerate(sr)
                f.writeframes(pcm.tobytes())
            res = {'out': job['out'], 'sampleRate': sr, 'duration': len(pcm) / sr, 'recorded': True,
                   'phonemes': ''.join(phon), 'words': word_times(pcm, sr, phon, spans)}
            sys.stdout.write(json.dumps(res, ensure_ascii=False) + '\n')
            sys.stdout.flush()
            continue
        ids = voice.phonemes_to_ids(phon)
        cfg = SynthesisConfig(speaker_id=int(job.get('speaker', 0)), length_scale=float(job.get('lengthScale', 1.0)),
                              noise_scale=float(job.get('noiseScale', 0.55)), noise_w_scale=float(job.get('noiseW', 0.6)))
        audio = voice.phoneme_ids_to_audio(ids, cfg)
        if isinstance(audio, tuple):
            audio = audio[0]
        audio = np.asarray(audio, dtype=np.float32).flatten()
        pcm = np.clip(audio * 32767, -32768, 32767).astype(np.int16)
        sr = voice.config.sample_rate
        with wave.open(job['out'], 'wb') as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(sr)
            f.writeframes(pcm.tobytes())
        res = {'out': job['out'], 'sampleRate': sr, 'duration': len(pcm) / sr,
               'phonemes': ''.join(phon), 'words': word_times(pcm, sr, phon, spans)}
        sys.stdout.write(json.dumps(res, ensure_ascii=False) + '\n')
        sys.stdout.flush()


if __name__ == '__main__':
    main()
