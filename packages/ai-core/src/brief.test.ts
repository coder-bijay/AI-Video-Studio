import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { StructuredScript } from '@avs/shared-types';
import { briefRules, mergeBrief, readBrief, storyboardRules } from './brief';
import { briefDurationSec } from './pasted-script';

const PLAN = `Make a 60 second video about the water cycle for kids aged 6-9.
Style: bright cartoon, soft colours
Tone: cheerful and simple
Music: gentle ukulele

Steps:
1. Show the sun warming the ocean, with little wavy lines rising
2. Explain how the water vapour cools and forms clouds
3. Rain falling on green mountains
4. Narration: And the water flows back to the sea, ready to start again!

CTA: Follow for more science fun!`;

test('a basic idea is an idea', () => {
  assert.equal(readBrief('lions').kind, 'idea');
  assert.equal(readBrief('5 surprising facts about how cats see at night').kind, 'idea');
  assert.equal(readBrief('Make a video about volcanoes for kids. Keep it fun.').kind, 'idea');
  assert.equal(readBrief('How volcanoes erupt, in 60 seconds').script.settings.durationSec, 60);
  const b = readBrief('Topic: bees\nDuration: 45 seconds\nAudience: kids');
  assert.equal(b.kind, 'idea');
  assert.equal(b.script.settings.durationSec, 45);
  assert.match(briefRules(b).join(' '), /about: bees.*Audience.*kids/);
});

test('a plan with steps: settings read, steps become scenes, instructions never spoken', () => {
  const b = readBrief(PLAN);
  assert.equal(b.kind, 'brief');
  const s = b.script;
  assert.equal(s.settings.durationSec, 60);
  assert.equal(s.settings.style, 'bright cartoon, soft colours');
  assert.equal(s.settings.tone, 'cheerful and simple');
  assert.equal(s.settings.music, 'gentle ukulele');
  assert.deepEqual(s.settings.notes, ['Make a 60 second video about the water cycle for kids aged 6-9.']);
  // 4 steps + the CTA scene.
  assert.equal(s.scenes.length, 5);
  assert.equal(s.scenes[0]!.visualPrompt, 'Show the sun warming the ocean, with little wavy lines rising');
  assert.equal(s.scenes[0]!.visualGiven, true);
  assert.equal(s.scenes[1]!.brief, 'Explain how the water vapour cools and forms clouds');
  assert.equal(s.scenes[1]!.narration, '');
  assert.equal(s.scenes[3]!.narration, 'And the water flows back to the sea, ready to start again!');
  assert.equal(s.scenes[4]!.narration, 'Follow for more science fun!');
  assert.deepEqual(b.gaps.narration, [1, 2, 3]);
  const spoken = s.scenes.map((x) => x.narration).join(' ');
  assert.ok(!/Make a 60|Explain how/.test(spoken));
  const rules = briefRules(b).join(' ');
  assert.match(rules, /bright cartoon/);
  assert.match(rules, /Owner's instruction: Make a 60 second video/);
  assert.match(storyboardRules(b).join(' '), /Return exactly 5 scenes/);
});

test('headed scenes with a picture and an instruction but no words are a plan', () => {
  const b = readBrief(
    'Scene 1: Close-up of a hummingbird\nTalk about how fast its wings beat\n\nScene 2\nVisual: a flower field\nNarration: Flowers feed them all day long.',
  );
  assert.equal(b.kind, 'brief');
  assert.equal(b.script.scenes[0]!.visualPrompt, 'Close-up of a hummingbird');
  assert.equal(b.script.scenes[0]!.brief, 'Talk about how fast its wings beat');
  assert.equal(b.script.scenes[1]!.narration, 'Flowers feed them all day long.');
});

test('a full script is a script; viewer calls stay spoken', () => {
  const b = readBrief('Scene 1\nNarration: Owls hunt at night.\nScene 2\nNarration: Make sure to subscribe for more owls!');
  assert.equal(b.kind, 'script');
  assert.equal(b.script.scenes[1]!.narration, 'Make sure to subscribe for more owls!');
  // Long plain prose is a script too.
  assert.equal(readBrief(Array(30).fill('Owls can see well in the dark.').join(' ')).kind, 'script');
});

test('lines under an explicit Narration label are spoken even if they look like instructions', () => {
  const b = readBrief('Scene 1\nNarration: Use your eyes and look up at night.');
  assert.equal(b.script.scenes[0]!.narration, 'Use your eyes and look up at night.');
});

test('mergeBrief keeps every owner part and fills only the gaps', () => {
  const b = readBrief(PLAN);
  const ai: StructuredScript = {
    title: 'AI title',
    greeting: 'Hi!',
    hook: 'AI hook',
    intro: '',
    keyPoints: [],
    scenes: [1, 2, 3, 4, 5].map((i) => ({
      order: i,
      durationSec: 5,
      narration: `AI words ${i}.`,
      visualPrompt: `AI picture ${i}`,
      onScreenText: `AI text ${i}`,
      mode: 'AI_IMAGE' as const,
      claimIds: [],
    })),
    cta: 'AI cta',
    ending: '',
    metadata: { description: 'AI description', caption: 'AI caption', hashtags: ['#ai'], thumbnailText: 'AI thumb' },
  };
  const m = mergeBrief(b.script, ai);
  assert.deepEqual(
    m.scenes.map((s) => s.narration),
    ['AI words 1.', 'AI words 2.', 'AI words 3.', 'And the water flows back to the sea, ready to start again!', 'Follow for more science fun!'],
  );
  assert.equal(m.scenes[0]!.visualPrompt, 'Show the sun warming the ocean, with little wavy lines rising');
  assert.equal(m.scenes[1]!.visualPrompt, 'AI picture 2');
  assert.equal(m.cta, 'Follow for more science fun!');
  assert.equal(m.title, 'AI title'); // the owner gave no title
  assert.deepEqual(m.metadata.hashtags, ['#ai']); // nor hashtags
  // AI returned too few scenes: the owner's scenes still all stay.
  assert.equal(mergeBrief(b.script, { ...ai, scenes: ai.scenes.slice(0, 1) }).scenes.length, 5);
});

test('briefDurationSec', () => {
  assert.equal(briefDurationSec('60 seconds'), 60);
  assert.equal(briefDurationSec('1 minute'), 60);
  assert.equal(briefDurationSec('1:30'), 90);
  assert.equal(briefDurationSec('2 min 15 s'), 135);
  assert.equal(briefDurationSec('90s'), 90);
  assert.equal(briefDurationSec('5 s'), undefined);
  assert.equal(briefDurationSec('short'), undefined);
});

test('markdown headings are the title or labels, never spoken', () => {
  const b = readBrief('# Video brief: Why Do Cats Purr?\n\n## Hook\nHave you ever wondered why cats purr?\n\n## Scene 1\nExplain what makes the sound.');
  assert.equal(b.script.title, 'Why Do Cats Purr?');
  assert.equal(b.script.hook, 'Have you ever wondered why cats purr?');
  assert.deepEqual(
    b.script.scenes.map((x) => x.narration),
    ['Have you ever wondered why cats purr?', ''],
  );
  assert.equal(b.kind, 'brief');
});
