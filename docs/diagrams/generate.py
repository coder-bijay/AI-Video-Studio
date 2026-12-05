"""Generates docs/diagrams/flow-diagram.html and docs/diagrams/user-guide.html (SVG diagrams)."""
import html, os, sys

OUT = sys.argv[1]

C = {
    'blue': ('#eef2ff', '#4f46e5'), 'green': ('#ecfdf5', '#059669'), 'amber': ('#fffbeb', '#d97706'),
    'red': ('#fff1f2', '#e11d48'), 'gray': ('#f8fafc', '#64748b'), 'violet': ('#f5f3ff', '#7c3aed'), 'teal': ('#f0fdfa', '#0d9488'),
}


class Svg:
    def __init__(self, w, h):
        self.w, self.h, self.parts = w, h, []

    def box(self, x, y, w, h, title, sub='', tone='blue', r=10, bold=True):
        fill, stroke = C[tone]
        self.parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="1.6"/>')
        lines = [title] + ([] if not sub else sub.split('\n'))
        total = 17 + 14 * (len(lines) - 1)
        ty = y + h / 2 - total / 2 + 13
        self.parts.append(f'<text x="{x + w / 2}" y="{ty}" text-anchor="middle" font-size="13" font-weight="{700 if bold else 500}" fill="#0f172a">{html.escape(title)}</text>')
        for i, s in enumerate(lines[1:]):
            self.parts.append(f'<text x="{x + w / 2}" y="{ty + 17 + i * 14}" text-anchor="middle" font-size="10.5" fill="#475569">{html.escape(s)}</text>')
        return (x, y, w, h)

    def diamond(self, cx, cy, w, h, text, tone='amber'):
        fill, stroke = C[tone]
        pts = f'{cx},{cy - h / 2} {cx + w / 2},{cy} {cx},{cy + h / 2} {cx - w / 2},{cy}'
        self.parts.append(f'<polygon points="{pts}" fill="{fill}" stroke="{stroke}" stroke-width="1.6"/>')
        for i, s in enumerate(text.split('\n')):
            n = len(text.split('\n'))
            self.parts.append(f'<text x="{cx}" y="{cy + 4 + (i - (n - 1) / 2) * 14}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#0f172a">{html.escape(s)}</text>')

    def arrow(self, pts, label='', color='#334155', dash=False, lx=None, ly=None):
        d = 'M ' + ' L '.join(f'{x},{y}' for x, y in pts)
        da = ' stroke-dasharray="5 4"' if dash else ''
        self.parts.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="1.6"{da} marker-end="url(#ah)"/>')
        if label:
            (x1, y1), (x2, y2) = pts[-2], pts[-1]
            x = lx if lx is not None else (x1 + x2) / 2
            y = ly if ly is not None else (y1 + y2) / 2 - 6
            self.parts.append(f'<text x="{x}" y="{y}" text-anchor="middle" font-size="10.5" font-weight="600" fill="{color}" paint-order="stroke" stroke="#fff" stroke-width="4">{html.escape(label)}</text>')

    def text(self, x, y, s, size=11, weight=400, color='#475569', anchor='start'):
        self.parts.append(f'<text x="{x}" y="{y}" text-anchor="{anchor}" font-size="{size}" font-weight="{weight}" fill="{color}">{html.escape(s)}</text>')

    def lane(self, x, y, w, h, label, tone='gray'):
        fill, stroke = C[tone]
        self.parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="14" fill="{fill}" stroke="{stroke}" stroke-width="1" stroke-dasharray="6 4" opacity="0.9"/>')
        self.parts.append(f'<text x="{x + 12}" y="{y + 18}" font-size="11" font-weight="700" fill="{stroke}" letter-spacing="0.06em" paint-order="stroke" stroke="{fill}" stroke-width="6">{html.escape(label.upper())}</text>')

    def render(self):
        defs = '<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#334155"/></marker></defs>'
        return f'<svg viewBox="0 0 {self.w} {self.h}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter, -apple-system, Helvetica, Arial, sans-serif">{defs}{"".join(self.parts)}</svg>'


def R(b):  # right-middle
    x, y, w, h = b; return (x + w, y + h / 2)
def L(b):
    x, y, w, h = b; return (x, y + h / 2)
def T(b):
    x, y, w, h = b; return (x + w / 2, y)
def B(b):
    x, y, w, h = b; return (x + w / 2, y + h)


CSS = """
@page { size: A4 landscape; margin: 14mm; }
* { box-sizing: border-box; }
body { font-family: Inter, -apple-system, Helvetica, Arial, sans-serif; color: #0f172a; margin: 0; }
.page { page-break-after: always; break-after: page; }
.page:last-child { page-break-after: auto; break-after: auto; }
h1 { font-size: 24px; margin: 0 0 4px; }
h2 { font-size: 18px; margin: 0 0 4px; }
h3 { font-size: 13px; margin: 10px 0 4px; }
p.lead { color: #475569; margin: 0 0 10px; font-size: 12px; }
.small { font-size: 10.5px; color: #475569; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.grid3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; }
.card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; font-size: 11px; line-height: 1.45; }
.card h3 { margin-top: 0; }
.card ul, .card ol { margin: 4px 0 0; padding-left: 16px; }
.tag { display: inline-block; font-size: 10px; font-weight: 700; padding: 1px 7px; border-radius: 99px; background: #eef2ff; color: #4338ca; margin-right: 4px; }
.cover { display: flex; flex-direction: column; justify-content: center; min-height: 170mm; }
.cover h1 { font-size: 34px; }
.foot { font-size: 9.5px; color: #94a3b8; margin-top: 6px; }
table { border-collapse: collapse; width: 100%; font-size: 10.5px; }
td, th { border: 1px solid #e2e8f0; padding: 5px 7px; text-align: left; vertical-align: top; }
th { background: #f8fafc; }
"""


def doc(title, body):
    return f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>{html.escape(title)}</title><style>{CSS}</style></head><body>{body}</body></html>'


# ---------------------------------------------------------------- FLOW DIAGRAM
def pipeline():
    s = Svg(1060, 520)
    s.lane(10, 10, 1040, 150, 'You (in the browser)', 'blue')
    s.lane(10, 175, 1040, 190, 'Server: API + background workers', 'violet')
    s.lane(10, 380, 1040, 130, 'Outside services', 'gray')
    W, H = 130, 56
    idea = s.box(30, 50, W, H, '1. Idea', 'type a topic,\nlength, photos', 'blue')
    facts = s.box(215, 50, W, H, '2. Fact-check', 'review every fact', 'blue')
    script = s.box(400, 50, W, H, '3. Script', 'read & edit scenes', 'blue')
    voice = s.box(585, 50, W, H, '4. Voice & media', 'pick voice, photos', 'blue')
    review = s.box(770, 50, W, H, '5. Review', 'watch, approve', 'blue')
    out = s.box(925, 50, 110, H, '6–7. Share', 'export a file\nor post', 'green')

    cls = s.box(30, 220, W, 54, 'Classify', 'factual / fiction /\nmixed + risk', 'violet')
    res = s.box(215, 220, W, 54, 'Research', 'sources fetched\n& read', 'violet')
    s.diamond(280, 322, 150, 64, 'Every fact\nVERIFIED?', 'amber')
    scr = s.box(400, 220, W, 54, 'Write script', 'only verified facts', 'violet')
    ren = s.box(585, 220, W, 54, 'Render', 'FFmpeg: voice,\ncaptions, scenes', 'violet')
    appr = s.box(770, 220, W, 54, 'Approval', 'locked to this exact\nrevision + checksum', 'violet')
    pub = s.box(925, 220, 110, 54, 'Publish worker', 'one job per\ndestination', 'violet')

    ai = s.box(30, 420, 160, 60, 'AI text model', 'Gemini or OpenAI', 'gray', bold=False)
    web = s.box(215, 420, 160, 60, 'Web sources', 'AI-suggested pages,\nWikipedia fallback', 'gray', bold=False)
    el = s.box(520, 420, 160, 60, 'ElevenLabs', 'natural voice, 90+\nlanguages', 'gray', bold=False)
    st = s.box(700, 420, 150, 60, 'File storage', 'MinIO / S3 / R2', 'gray', bold=False)
    soc = s.box(870, 420, 165, 60, 'Social platforms', 'YouTube · Instagram\n· TikTok', 'gray', bold=False)

    for a, b in [(idea, facts), (facts, script), (script, voice), (voice, review), (review, out)]:
        s.arrow([R(a), L(b)])
    for a, b in [(idea, cls), (script, scr), (voice, ren), (review, appr), (out, pub)]:
        s.arrow([B(a), T(b)], dash=True)
    s.arrow([R(cls), L(res)])
    s.arrow([B(res), (280, 290)])
    s.arrow([(355, 322), (465, 322), B(scr)], 'yes', '#059669', lx=410, ly=316)
    s.arrow([(205, 322), (180, 322), (180, 120), (240, 120), (240, 106)], 'no → you fix it', '#e11d48', lx=232, ly=150)
    s.arrow([R(appr), L(pub)])
    s.arrow([B(cls), (110, 420)], dash=True, color='#64748b')
    s.arrow([(345, 247), (392, 247), (392, 450), (375, 450)], dash=True, color='#64748b')
    s.arrow([B(ren), (600, 420)], dash=True, color='#64748b')
    s.arrow([(690, 274), (775, 420)], dash=True, color='#64748b')
    s.arrow([B(pub), (980, 420)], dash=True, color='#64748b')
    s.text(800, 350, 'Fiction skips sourcing for invented events; safety and age checks still apply.', 10.5, 500, '#7c3aed', 'middle')
    return s.render()


def architecture():
    s = Svg(1060, 440)
    br = s.box(20, 180, 150, 70, 'Browser', 'Next.js web app\n(Vercel)', 'blue')
    api = s.box(240, 180, 170, 70, 'API', 'NestJS /api/v1\nlogin, owner checks', 'violet')
    pg = s.box(480, 40, 160, 60, 'PostgreSQL', 'projects, facts, videos', 'teal')
    rd = s.box(480, 190, 160, 50, 'Redis queues', 'BullMQ jobs', 'teal')
    s3 = s.box(480, 330, 160, 60, 'File storage', 'MinIO / S3 / R2', 'teal')
    ws = [
        ('Content worker', 'classify, research,\nscript', 20),
        ('Verification worker', 'fact checks', 105),
        ('Video worker', 'voice, render,\nimports, cleanup', 190),
        ('Publishing worker', 'YouTube, Instagram,\nTikTok', 275),
    ]
    boxes = []
    for t, sub, y in ws:
        boxes.append(s.box(710, y + 20, 160, 62, t, sub, 'amber'))
    ext = [('AI text', 'Gemini / OpenAI', 40), ('Sources', 'web + Wikipedia', 130), ('ElevenLabs', 'voices', 220), ('Social APIs', 'YT / IG / TikTok', 310)]
    eb = [s.box(915, y, 130, 56, t, sub, 'gray', bold=False) for t, sub, y in ext]
    s.arrow([R(br), L(api)], 'HTTPS + cookie', lx=205, ly=205)
    s.arrow([(410, 195), (480, 70)], 'read/write', lx=430, ly=120)
    s.arrow([R(api), L(rd)], 'queue job → 202', lx=445, ly=208)
    s.arrow([(410, 235), (480, 360)], 'signed URLs', lx=430, ly=320)
    for b in boxes:
        s.arrow([R(rd), L(b)], color='#94a3b8')
    s.arrow([R(boxes[0]), L(eb[0])], color='#64748b', dash=True)
    s.arrow([R(boxes[0]), L(eb[1])], color='#64748b', dash=True)
    s.arrow([R(boxes[2]), L(eb[2])], color='#64748b', dash=True)
    s.arrow([R(boxes[3]), L(eb[3])], color='#64748b', dash=True)
    s.text(530, 425, 'Workers also write results to PostgreSQL and files to storage. Tokens and app keys are stored encrypted (AES-256-GCM) and never logged.', 10.5, 500, '#475569', 'middle')
    return s.render()


def publishing_flow():
    s = Svg(1060, 300)
    a = s.box(20, 40, 170, 64, 'Social accounts page', 'paste app keys once\nper platform', 'blue')
    b = s.box(230, 40, 150, 64, 'Connect', 'sign in on the\nplatform (OAuth)', 'blue')
    c = s.box(420, 40, 170, 64, 'Channel', 'e.g. motoupdates =\nYT + IG + TikTok', 'blue')
    d = s.box(630, 40, 170, 64, 'Post step', 'pick channel or one\naccount, privacy', 'blue')
    e = s.box(840, 40, 200, 64, 'Confirm', 'lists every destination\nbefore anything posts', 'green')
    for x, y in [(a, b), (b, c), (c, d), (d, e)]:
        s.arrow([R(x), L(y)])
    s.diamond(940, 175, 170, 70, 'Approved this\nexact revision?', 'amber')
    s.arrow([B(e), (940, 140)])
    yt = s.box(560, 235, 150, 52, 'YouTube', 'upload + thumbnail', 'red')
    ig = s.box(730, 235, 150, 52, 'Instagram', 'Reel (public only)', 'violet')
    tt = s.box(900, 235, 150, 52, 'TikTok', 'public / private', 'gray')
    s.arrow([(855, 175), (635, 175), T(yt)], 'yes: one job each', '#059669', lx=740, ly=169)
    s.arrow([(805, 175), T(ig)], color='#059669')
    s.arrow([(940, 210), (940, 222), (975, 222), T(tt)], color='#059669')
    s.text(20, 175, 'If not approved, or the video changed after approval, posting is refused.', 11, 600, '#e11d48')
    s.text(20, 195, 'Each platform succeeds or fails on its own; a failed one can be retried without duplicating the others.', 11, 400, '#475569')
    s.text(20, 215, 'Instagram and TikTok need the https (hosted) site to connect; Instagram also needs public file storage.', 11, 400, '#475569')
    return s.render()


def project_lifecycle():
    s = Svg(1060, 250)
    act = s.box(40, 90, 160, 64, 'Active project', 'shown in Projects', 'blue')
    arc = s.box(330, 20, 170, 64, 'Archived', 'hidden, nothing lost', 'gray')
    s.diamond(415, 190, 200, 76, 'Type the project\nname to confirm?', 'amber')
    gone = s.box(640, 158, 190, 64, 'Deleted forever', 'videos, facts, scripts,\nrenders, its own files', 'red')
    keep = s.box(870, 158, 170, 64, 'Kept', 'posts on platforms;\nmedia other projects use', 'green')
    s.arrow([(200, 105), (330, 52)], 'Archive', lx=255, ly=68)
    s.arrow([(330, 70), (200, 120)], 'Restore', lx=275, ly=110, color='#059669')
    s.arrow([(200, 140), (315, 190)], 'Delete', '#e11d48', lx=245, ly=180)
    s.arrow([(415, 84), (415, 152)], 'Delete', '#e11d48', lx=440, ly=125)
    s.arrow([(515, 190), L(gone)], 'yes', '#e11d48', lx=575, ly=184)
    s.arrow([R(gone), L(keep)], color='#059669', dash=True)
    s.text(640, 40, 'Delete is refused while a video is rendering or posting.', 11, 600, '#d97706')
    s.text(640, 58, 'Files are removed first; if storage fails nothing changes and you can try again.', 11, 400, '#475569')
    return s.render()


flow = doc('AI Video Studio — Flow diagrams', f"""
<div class="page"><h1>AI Video Studio — Flow diagrams</h1>
<p class="lead">From an idea to a published video. Top row: what you do. Middle: what the server does. Bottom: outside services it uses.</p>
{pipeline()}
<div class="grid3" style="margin-top:8px">
<div class="card"><h3>Fact gate (hard rule)</h3>A script for a factual video is only written when every fact is VERIFIED with a real source. Partly verified, unverified, contradicted or outdated facts block it. AI confidence never counts.</div>
<div class="card"><h3>Approval binds to one render</h3>You approve one exact video revision (checked by checksum). Re-rendering makes a new revision that needs approving again.</div>
<div class="card"><h3>Long work runs in the background</h3>Research, rendering and posting are queued jobs; the page shows live progress and you can leave and come back.</div>
</div></div>

<div class="page"><h2>System architecture</h2>
<p class="lead">Every request is checked for the signed-in owner; another owner's ids behave like they don't exist.</p>
{architecture()}
</div>

<div class="page"><h2>Social posting flow</h2>
<p class="lead">One-time setup, then pick a channel when posting.</p>
{publishing_flow()}
<h2 style="margin-top:14px">Project lifecycle: archive, restore, delete</h2>
<p class="lead">Archive to tidy up safely; Delete only when you want everything gone.</p>
{project_lifecycle()}
<p class="foot">Generated from docs/diagrams/*.html. Re-export with Chrome “Save as PDF” (A4 landscape) or the command in docs/diagrams/README.md.</p>
</div>
""")


# ---------------------------------------------------------------- USER GUIDE
def steps_strip():
    s = Svg(1060, 150)
    names = [('Idea', 'describe it', 'blue'), ('Fact-check', 'sources for\nevery fact', 'amber'), ('Script', 'AI writes\nscenes', 'blue'), ('Voice & media', 'voice, photos', 'blue'),
             ('Video & review', 'preview, edit,\napprove', 'amber'), ('Export', 'download +\nhashtags', 'green'), ('Post', 'YouTube, IG,\nTikTok', 'green')]
    bw, gap = 128, 22
    prev = None
    for i, (t, sub, tone) in enumerate(names):
        x = 15 + i * (bw + gap)
        b = s.box(x, 40, bw, 70, f'{i + 1}. {t}', sub, tone)
        if prev:
            s.arrow([R(prev), L(b)])
        prev = b
    s.text(530, 25, 'The video workspace walks you through these steps in order. Amber steps need your decision.', 11.5, 600, '#475569', 'middle')
    s.text(530, 135, 'You can jump back to any finished step; changing the script or media makes a new video revision.', 10.5, 400, '#64748b', 'middle')
    return s.render()


def nav_map():
    s = Svg(1060, 290)
    side = s.box(20, 20, 190, 255, '', '', 'gray')
    items = [('Start', None), ('Home', 'start here, see what needs you'), ('1 · Make', None), ('Projects', 'group videos; voice & rules'),
             ('Photos & clips', 'upload media for scenes'), ('My videos', 'every video, its stage; delete'), ('2 · Share', None), ('Social accounts', 'app keys, connect, channels'), ('Posting history', 'every post and its status'),
             ('Account', None), ('Settings', 'audiences, profile, delete account')]
    y = 42
    for name, desc in items:
        if desc is None:
            s.text(36, y, name.upper(), 10, 700, '#64748b'); y += 16; continue
        s.text(44, y, name, 12, 600, '#0f172a')
        s.arrow([(200, y - 4), (280, y - 4)], color='#cbd5e1')
        s.text(290, y, desc, 11.5, 400, '#334155')
        y += 22
    s.box(620, 40, 410, 80, '+ New video (top of the sidebar)', 'the fastest start: topic → length → photos →\nthe workspace opens at step 1', 'green')
    s.box(620, 140, 410, 80, 'Profile menu (bottom of the sidebar)', 'your name, password, sign out', 'blue')
    return s.render()


def social_setup():
    s = Svg(1060, 170)
    t = [('Open Social accounts', 'pick a platform card', 'blue'), ('Follow the steps', 'create the developer app\non the platform', 'blue'),
         ('Copy redirect URL', 'paste it in the\nplatform console', 'blue'), ('Paste the 2 keys', 'saved encrypted;\nsecret never shown', 'blue'),
         ('Connect', 'sign in on the platform', 'green'), ('Make a channel', 'link YT + IG + TikTok\nunder one name', 'green')]
    prev = None
    for i, (a, b, tone) in enumerate(t):
        bx = s.box(15 + i * 175, 30, 155, 72, a, b, tone)
        if prev:
            s.arrow([R(prev), L(bx)])
        prev = bx
    s.text(530, 140, 'YouTube works on localhost. Instagram and TikTok only accept https: do their setup on the hosted site.', 11.5, 600, '#d97706', 'middle')
    return s.render()


guide = doc('AI Video Studio — User guide', f"""
<div class="page cover">
<p class="tag">User guide</p>
<h1>AI Video Studio</h1>
<p class="lead" style="font-size:15px;max-width:640px">Turn an idea into a fact-checked, narrated short video, then export it or post it to YouTube, Instagram and TikTok. This guide shows where everything is and what each step does.</p>
<div class="grid3" style="max-width:900px;margin-top:16px">
<div class="card"><h3>1 · Make a video</h3>New video → Manual (7 steps) or Auto (just review).</div>
<div class="card"><h3>2 · Set up posting</h3>Social accounts → keys → Connect → Channel.</div>
<div class="card"><h3>3 · Keep things tidy</h3>Projects → Archive, Restore or Delete.</div>
</div>
</div>

<div class="page"><h2>Where things are</h2>
<p class="lead">The sidebar follows the work: start, make (projects → photos → videos), share (accounts → posts), account.</p>
{nav_map()}
</div>

<div class="page"><h2>Making a video, step by step</h2>
{steps_strip()}
<div class="grid" style="margin-top:6px">
<div class="card"><h3>1. Idea</h3>Type your topic in plain words, choose the length (15–90 s) and add your own photos or clips if you like. The AI works out whether it is factual, fiction or mixed, and how risky it is.</div>
<div class="card"><h3>2. Fact-check</h3>The app finds real sources and checks each fact. For every fact choose: keep (verified), fix the wording, or remove it. A factual script can't be written until every fact is verified. Fiction skips this for invented events.</div>
<div class="card"><h3>3. Script</h3>The AI writes scenes using only verified facts. Read it, edit any line, or regenerate.</div>
<div class="card"><h3>4. Voice &amp; media</h3>Pick an ElevenLabs voice and language (90+), adjust pace and pronunciation, and place photos or clips on scenes.</div>
<div class="card"><h3>5. Video &amp; review</h3>The video renders in the background with captions. Watch it, edit scenes if needed (this makes a new revision), then Approve. Approval covers that exact revision only.</div>
<div class="card"><h3>6. Export · 7. Post</h3>Download the MP4, captions and hashtags, or post: choose a channel (all its platforms) or one account, set title, description and privacy, then confirm the list of destinations.</div>
</div></div>

<div class="page"><h2>Manual or Auto</h2>
<p class="lead">On <b>New video</b>, choose how to make it. You can switch either way later from the banner at the top of the video.</p>
<div class="grid">
<div class="card"><h3>Manual</h3>You run each of the seven steps yourself: check every fact, read and edit the script, pick the voice and place your photos.</div>
<div class="card"><h3>Auto</h3>Type your idea, tick the safety confirmation and press Start. The app understands the idea, finds sources, keeps only facts that real sources back (the rest are left out, never guessed), writes the script, records the voice, puts your photos first and public domain photos (no copyright, no credit needed) on the other scenes, renders, and makes a thumbnail. Then it waits for you.</div>
<div class="card"><h3>Change anything</h3>Auto mode is a starting point. Open any step and edit it: facts, script, photos, timing. Save an edited script or finish the fact check, and auto mode carries on from there with a new voice, video and review. Transitions are picked for you: fades, with hard cuts on very short scenes.</div>
<div class="card"><h3>If auto mode pauses</h3>The banner turns amber and says why (e.g. no fact could be backed, or the AI service was busy). Fix it in that step, or press <b>Continue automatically</b>. <b>Switch to manual</b> takes over by hand.</div>
<div class="card"><h3>After you approve</h3><b>Post to all linked accounts</b>: one dialog lists every connected account (or one channel's), with the script's title, platform hashtags and the auto thumbnail. Untick any account, choose Everyone or Only me, confirm. Or use the Post step to pick accounts and edit details yourself.</div>
</div></div>

<div class="page"><h2>Copyright safety</h2>
<p class="lead">Everything in a video is yours, public domain, or drawn by the app.</p>
<div class="grid">
<div class="card"><h3>Pictures</h3>Your uploads, public domain photos (CC0 / Public Domain Mark from curated collections; never self-labelled uploads; licence re-checked before download), or animated backgrounds. Each scene in the editor shows a badge: <b>Public domain</b>, <b>Your upload</b>, <b>Made by the app</b> or <b>Credit needed</b>. <b>✨ Free photo</b> lets the app pick a public domain photo for a scene; <b>Matching photos</b> shows your media and public domain photos that fit the scene.</div>
<div class="card"><h3>Words</h3>Facts come from sources; the wording is the app's own. A script that repeats 10+ words in a row from a source is rewritten, and refused if it still copies.</div>
<div class="card"><h3>Other creators</h3>YouTube, TikTok, Instagram and other social posts are never used as sources or media. Links to them are refused.</div>
<div class="card"><h3>Sound and voice</h3>Narration only, no music. ElevenLabs allows commercial use on paid plans; the free plan is non-commercial.</div>
</div></div>

<div class="page"><h2>Setting up social posting (one time per platform)</h2>
{social_setup()}
<table style="margin-top:6px"><tr><th>Platform</th><th>What you need</th><th>Before the platform reviews your app</th></tr>
<tr><td>YouTube</td><td>Google Cloud project, YouTube Data API v3, OAuth client (Web)</td><td>Uploads are private; add yourself as a test user</td></tr>
<tr><td>Instagram</td><td>Meta app with “Instagram API with Instagram Login”; Business or Creator account</td><td>Only accounts added as testers can connect; Reels are always public; needs public file storage (e.g. Cloudflare R2)</td></tr>
<tr><td>TikTok</td><td>TikTok developer app with Login Kit + Content Posting API (Direct Post)</td><td>Posts can only be Private; add your account as a sandbox target user</td></tr></table>
<div class="grid" style="margin-top:10px">
<div class="card"><h3>Channels</h3>A channel groups one account per platform under a name, e.g. <b>motoupdates</b> = its YouTube + Instagram + TikTok. Other brands get their own channel. When posting, pick the channel and tick which of its platforms to use.</div>
<div class="card"><h3>If a post fails</h3>Open <b>Posting history</b>. Each platform has its own status and reason; retry only the one that failed. Expired sign-ins show a Reconnect button on Social accounts.</div>
</div></div>

<div class="page"><h2>Projects: archive, restore and delete</h2>
<p class="lead">Open <b>Projects</b> → a project. The buttons are at the top right.</p>
{project_lifecycle()}
<div class="grid3" style="margin-top:8px">
<div class="card"><h3>Archive</h3>Hides the project from the list. Everything is kept. Find it again with “Show archived”.</div>
<div class="card"><h3>Restore</h3>On an archived project: brings it back to the active list.</div>
<div class="card"><h3>Delete</h3>Permanent. Type the project name to confirm. Removes its videos, research, scripts, renders, posting history and its own uploads. Posts already live on platforms stay there. Not possible while a video is rendering or posting.</div>
</div>
<h3 style="margin-top:14px">Quick fixes</h3>
<table><tr><th>You see</th><th>Do this</th></tr>
<tr><td>“Set up first” on a platform</td><td>Add that platform's app keys on Social accounts</td></tr>
<tr><td>“only accepts https addresses”</td><td>Do Instagram/TikTok setup on the hosted site, not localhost</td></tr>
<tr><td>Script button disabled</td><td>Finish the fact-check: every fact must be verified, fixed or removed</td></tr>
<tr><td>Post button disabled</td><td>Approve the current video revision first; check privacy matches the platform</td></tr>
<tr><td>Delete refused</td><td>Wait for the render or post in progress to finish</td></tr>
<tr><td>Render disabled in the scene editor</td><td>Read the Timing box: press “Fit to N s”, or lengthen scenes whose words would be cut off</td></tr>
<tr><td>Remove one video</td><td>My videos (or the video page) → Delete, tick the box. Library photos stay</td></tr></table>
</div>
""")

os.makedirs(OUT, exist_ok=True)
open(os.path.join(OUT, 'flow-diagram.html'), 'w').write(flow)
open(os.path.join(OUT, 'user-guide.html'), 'w').write(guide)
print('ok')
