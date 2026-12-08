import { describe, expect, it } from 'vitest';
import { detectBrief, extractSteps } from './detect.js';

const intent = (over: Partial<Parameters<typeof detectBrief>[1] & object> = {}) => ({
  durationSec: null,
  category: 'OTHER' as const,
  entities: [],
  contentType: 'FICTIONAL' as const,
  ...over,
});

describe('detectBrief', () => {
  it('treats a bare idea as IDEA and keeps the requested duration', () => {
    const b = detectBrief('A 30 second video about why cats purr', intent({ durationSec: 30 }));
    expect(b.mode).toBe('IDEA');
    expect(b.durationSec).toBe(30);
  });

  it('finds a kids rhyme and keeps the style reference link as a link only', () => {
    const b = detectBrief(
      'Make a nursery rhyme for toddlers about washing hands, like https://www.youtube.com/watch?v=abc123',
    );
    expect(b.mode).toBe('KIDS_RHYME');
    expect(b.referenceUrl).toBe('https://www.youtube.com/watch?v=abc123');
  });

  it('does not call a poem for adults a kids rhyme', () => {
    expect(detectBrief('Write a rhyme about autumn leaves for my poetry club').mode).toBe('IDEA');
  });

  it('uses EXACT_BRIEF only with a script to follow', () => {
    const b = detectBrief('Use this exactly as written.\nScript:\nHello there.\nBuy now.');
    expect(b.mode).toBe('EXACT_BRIEF');
    expect(b.script).toBe('Hello there.\nBuy now.');
    expect(detectBrief('Do it exactly like the famous ad').mode).not.toBe('EXACT_BRIEF');
  });

  it('finds footage, products and briefs with steps', () => {
    expect(detectBrief('Turn my holiday clips into a reel').mode).toBe('FOOTAGE');
    const p = detectBrief(
      'Launch video for the new Volt X electric bike',
      intent({ entities: [{ name: 'Volt X', type: 'PRODUCT' }] }),
    );
    expect(p).toMatchObject({ mode: 'PRODUCT', productName: 'Volt X' });
    expect(detectBrief('A bike ride through the hills at dawn').mode).toBe('IDEA');
    const s = detectBrief(
      'How to brew tea:\n1. Boil water\n2. Add leaves\n3. Wait 3 minutes\nCTA: Subscribe',
    );
    expect(s).toMatchObject({
      mode: 'BRIEF',
      steps: ['Boil water', 'Add leaves', 'Wait 3 minutes'],
      cta: 'Subscribe',
    });
  });
});

describe('extractSteps', () => {
  it('needs at least two list lines and reads bullets, numbers and "Step n:"', () => {
    expect(extractSteps('- only one')).toEqual([]);
    expect(extractSteps('Step 1: Open\nStep 2: Pour\n• Serve')).toEqual(['Open', 'Pour', 'Serve']);
  });

  it('turns on autopilot only when asked for the whole video', () => {
    expect(detectBrief('a bedtime story about a lost kite').autopilot).toBe(false);
    expect(
      detectBrief('a bedtime story about a lost kite, make the final video automatically')
        .autopilot,
    ).toBe(true);
    expect(detectBrief('Create a complete video about volcanoes end-to-end').autopilot).toBe(true);
  });
});
