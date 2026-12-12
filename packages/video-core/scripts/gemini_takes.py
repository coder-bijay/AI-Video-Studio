"""Voice every line of a song with Google's Gemini TTS, for a natural native Nepali accent.

The whole song goes in ONE request (the free tier allows about 10 a day), then a Whisper
transcript with word times is aligned to the known lyrics to cut it into one take per line,
each cut at the nearest pause. Takes are saved as <take-key>.wav, the names piper_ne.py looks
for, so a song spec with voice.natural.takes = <out_dir> sings with them.

  GEMINI_API_KEY=... python3 gemini_takes.py plan.json out_dir [voice] [model]

Needs: ffmpeg, numpy, faster-whisper (large-v3-turbo is downloaded on first use).
"""
import base64
import json
import os
import re
import subprocess
import sys
import time
import unicodedata
import urllib.error
import urllib.request

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
STYLE = ('native Nepali speaker from Kathmandu with a natural Nepali accent and clear pronunciation; '
         'cheerful, warm and gentle, like a teacher singing a rhyme to small children; '
         'pause clearly between lines')


def tts(text, voice, style, model):
    item = {'type': 'text', 'text': text, 'annotations': [{'type': 'speech_metadata', 'style': style}]}
    body = {'model': model, 'input': [{'type': 'user_input', 'content': [item]}],
            'response_format': {'type': 'audio'}, 'generation_config': {'speech_config': [{'voice': voice}]}}
    req = urllib.request.Request('https://generativelanguage.googleapis.com/v1beta/interactions',
                                 json.dumps(body).encode(),
                                 {'x-goog-api-key': os.environ['GEMINI_API_KEY'], 'Content-Type': 'application/json'})
    for attempt in range(5):
        try:
            r = json.load(urllib.request.urlopen(req, timeout=300))
            return base64.b64decode(r['steps'][-1]['content'][0]['data'])
        except urllib.error.HTTPError as e:
            msg = e.read().decode()[:300]
            if e.code in (429, 500, 503) and attempt < 4 and 'per day' not in msg:
                time.sleep(20 * (attempt + 1))
                continue
            raise SystemExit(f'Gemini TTS {e.code}: {msg}')


def take_key(text):
    out = subprocess.run([sys.executable, os.path.join(HERE, 'piper_ne.py'), '--take-key', text],
                         capture_output=True, text=True, check=True)
    return out.stdout.strip()


def main():
    plan, outdir = sys.argv[1], sys.argv[2]
    voice = sys.argv[3] if len(sys.argv) > 3 else 'Leda'
    model = sys.argv[4] if len(sys.argv) > 4 else 'gemini-3.8-flash-tts'
    texts = []
    for line in json.load(open(plan))['lines']:
        t = line['text'].strip()
        if t and t not in texts:
            texts.append(t)
    os.makedirs(outdir, exist_ok=True)
    full = os.path.join(outdir, f'song-{model}-{voice}.wav')
    if not os.path.exists(full):
        open(full, 'wb').write(tts('\n<long pause>\n'.join(texts), voice, STYLE, model))
    split(full, texts, outdir)


def split(full, texts, outdir):
    from faster_whisper import WhisperModel
    SR = 16000
    a = np.frombuffer(subprocess.run(['ffmpeg','-loglevel','error','-i',full,'-ac','1','-ar',str(SR),'-f','f32le','-'],capture_output=True).stdout, np.float32)
    m = WhisperModel('large-v3-turbo', device='cpu', compute_type='int8')
    segs, _ = m.transcribe(a, language='ne', beam_size=5, word_timestamps=True, initial_prompt=' '.join(texts)[:800],
                           condition_on_previous_text=False, vad_filter=False)
    keep = lambda s: re.sub(r'[^\u0900-\u0963\u0966-\u097F]', '', unicodedata.normalize('NFC', s))
    H = []  # (char, time)
    for s in segs:
        for w in s.words:
            cs = keep(w.word)
            for k, c in enumerate(cs):
                H.append((c, w.start + (w.end - w.start) * (k + 0.5) / len(cs)))
    R = []; ends = []
    for t in texts:
        R += list(keep(t)); ends.append(len(R))
    # global alignment R vs H
    n, mm = len(R), len(H)
    D = np.zeros((n + 1, mm + 1), np.int32); D[:, 0] = np.arange(n + 1); D[0, :] = np.arange(mm + 1)
    for i in range(1, n + 1):
        for j in range(1, mm + 1):
            D[i, j] = min(D[i-1, j] + 1, D[i, j-1] + 1, D[i-1, j-1] + (R[i-1] != H[j-1][0]))
    i, j = n, mm; match = [None] * n
    while i > 0 and j > 0:
        if D[i, j] == D[i-1, j-1] + (R[i-1] != H[j-1][0]): match[i-1] = j - 1; i -= 1; j -= 1
        elif D[i, j] == D[i-1, j] + 1: i -= 1
        else: j -= 1
    print(f'CER of take vs lyrics: {D[n, mm] / n:.3f}')
    def time_at(idx, last):
        rng = range(idx, -1, -1) if last else range(idx, n)
        for k in rng:
            if match[k] is not None: return H[match[k]][1]
        return None
    hop = int(SR * 0.01)
    env = np.sqrt(np.convolve(a ** 2, np.ones(hop * 3) / (hop * 3), 'same'))[::hop]
    # Estimated end of each line (start of next): from the alignment, else interpolated by letters.
    est = []
    for k in range(len(texts) - 1):
        t0, t1 = time_at(ends[k] - 1, True), time_at(ends[k], False)
        ok = (t0 is not None and t1 is not None and match[ends[k] - 1] is not None and match[ends[k]] is not None)
        est.append((t0 + t1) / 2 if ok else None)
    total = len(a) / SR
    anch = [(0, 0.0)] + [(ends[k], e) for k, e in enumerate(est) if e is not None] + [(ends[-1], total)]
    for k, e in enumerate(est):
        if e is None:
            pos = ends[k]
            lo = max(x for x in anch if x[0] <= pos); hi = min(x for x in anch if x[0] >= pos)
            est[k] = lo[1] + (hi[1] - lo[1]) * (pos - lo[0]) / max(1, hi[0] - lo[0])
    # Candidate cut points: the middle of every pause of 120 ms or more.
    quiet = env < max(env.max() * 0.02, 1e-4)
    cands = []
    i = 0
    while i < len(quiet):
        if quiet[i]:
            j = i
            while j < len(quiet) and quiet[j]: j += 1
            if j - i >= 12 and i > 0 and j < len(quiet): cands.append(((i + j) / 2 * 0.01, (j - i) * 0.01))
            i = j
        else: i += 1
    cuts = [0.0]
    for k, e in enumerate(est):
        opts = [c for c in cands if c[0] > cuts[-1] + 0.3]
        best = min(opts, key=lambda c: abs(c[0] - e) - 0.8 * min(c[1], 0.6)) if opts else (e, 0)
        cuts.append(best[0])
    cuts.append(len(a) / SR)
    os.makedirs(outdir, exist_ok=True)
    A24 = np.frombuffer(subprocess.run(['ffmpeg','-loglevel','error','-i',full,'-ac','1','-ar','24000','-f','s16le','-'],capture_output=True).stdout, np.int16)
    for k, t in enumerate(texts):
        seg = A24[int(cuts[k] * 24000): int(cuts[k + 1] * 24000)].astype(np.float32) / 32768
        nz = np.nonzero(np.abs(seg) > 0.01)[0]
        seg = seg[max(0, nz[0] - 480): nz[-1] + 1200] if len(nz) else seg
        key = take_key(t)
        subprocess.run(['ffmpeg','-loglevel','error','-y','-f','s16le','-ar','24000','-ac','1','-i','-', os.path.join(outdir, key + '.wav')],
                       input=(np.clip(seg, -1, 1) * 32767).astype(np.int16).tobytes(), check=True)
        hyp = ''.join(c for c, tm in H if cuts[k] <= tm < cuts[k + 1])
        print(f'{k:2d} {len(seg)/24000:5.2f}s {t}  |  {hyp}')


if __name__ == '__main__':
    main()
