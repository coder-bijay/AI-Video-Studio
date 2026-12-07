import { test } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import {
  parseJsonReply,
  claudeErrorMessage,
  claudeJsonCall,
  cooldownMs,
  createTextProvider,
  FailoverTextProvider,
  MockTextProvider,
  type TextAIProvider,
} from './index';

const DAILY = "The text AI's free daily limit is used up. It resets in about 5 hours. Add billing to the AI account or try again later.";

/** A mock AI whose planResearch fails with the given errors, in turn, then answers with its name. */
function fake(name: string, errors: string[] = []): TextAIProvider & { calls: number } {
  const m = new MockTextProvider();
  const p = Object.assign(Object.create(m) as TextAIProvider, { name, model: `${name}-model`, calls: 0 });
  p.planResearch = async () => {
    p.calls++;
    const e = errors.shift();
    if (e) throw new Error(e);
    return [name];
  };
  return p;
}

test('cooldowns: daily limit until the reset, no credits for an hour, busy for a minute, bad reply none', () => {
  assert.equal(cooldownMs(new Error(DAILY)), 5 * 3_600_000);
  assert.equal(cooldownMs(new Error('Text AI request to api.openai.com failed with status 429: the account has no credits left')), 3_600_000);
  assert.equal(cooldownMs(new Error('Text AI request to x failed with status 503')), 60_000);
  assert.equal(cooldownMs(new Error('Text AI request to api.anthropic.com failed with status 529: Claude is overloaded')), 60_000);
  assert.equal(cooldownMs(new Error('Model reply is not valid JSON')), 0);
});

test('a used-up AI hands the call to the next one and is skipped until it is back', async () => {
  let now = 0;
  const lines: string[] = [];
  const openai = fake('openai', ['Text AI request to api.openai.com failed with status 429: the account has no credits left']);
  const gemini = fake('gemini', [DAILY]);
  const claude = fake('claude');
  const ai = new FailoverTextProvider(
    [openai, gemini, claude],
    'failover',
    () => now,
    (l) => lines.push(l),
  );
  assert.equal(ai.chain, 'openai → gemini → claude');
  assert.deepEqual(await ai.planResearch([]), ['claude']);
  assert.equal(ai.name, 'claude');
  assert.equal(ai.model, 'claude-model');
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /openai failed .*trying gemini/);
  // Both benched: the next call goes straight to Claude.
  assert.deepEqual(await ai.planResearch([]), ['claude']);
  assert.equal(openai.calls, 1);
  assert.equal(gemini.calls, 1);
  // An hour later OpenAI is tried first again.
  now = 3_600_001;
  assert.deepEqual(await ai.planResearch([]), ['openai']);
});

test('a bad reply moves only that call on; the AI stays first', async () => {
  const openai = fake('openai', ['Model reply is not valid JSON']);
  const ai = new FailoverTextProvider(
    [openai, fake('gemini')],
    'failover',
    () => 0,
    () => {},
  );
  assert.deepEqual(await ai.planResearch([]), ['gemini']);
  assert.deepEqual(await ai.planResearch([]), ['openai']);
});

test('balance: ready AIs take turns', async () => {
  const ai = new FailoverTextProvider(
    [fake('openai'), fake('gemini'), fake('claude')],
    'balance',
    () => 0,
    () => {},
  );
  const got = [];
  for (let i = 0; i < 4; i++) got.push(...(await ai.planResearch([])));
  assert.deepEqual(got, ['openai', 'gemini', 'claude', 'openai']);
});

test('every AI used up for the day: the error leads with the soonest reset, so auto mode waits for it', async () => {
  const later = DAILY.replace('5 hours', '9 hours');
  const ai = new FailoverTextProvider(
    [
      fake('openai', ['Text AI request to api.openai.com failed with status 429: the account has no credits left']),
      fake('gemini', [later]),
      fake('claude', [DAILY]),
    ],
    'failover',
    () => 0,
    () => {},
  );
  await assert.rejects(ai.planResearch([]), (e: Error) => {
    assert.match(e.message, /^The text AI's free daily limit is used up\. It resets in about 5 hours/);
    assert.match(e.message, /also tried openai: .*; gemini: /);
    return true;
  });
});

test('a passing failure (busy) leads over used-up allowances', async () => {
  const ai = new FailoverTextProvider(
    [fake('openai', ['Text AI request to x failed with status 503']), fake('gemini', [DAILY])],
    'failover',
    () => 0,
    () => {},
  );
  await assert.rejects(ai.planResearch([]), (e: Error) => {
    assert.match(e.message, /Text AI request to x failed with status 503 \(openai; also tried gemini: free allowance used up for today\)/);
    // Auto mode must retry in minutes, not wait for a daily reset.
    assert.doesNotMatch(e.message, /daily limit is used up/);
    return true;
  });
});

test('factory: every AI with a key joins the chain, AI_PROVIDER goes first, failover can be turned off', () => {
  const all = createTextProvider({
    OPENAI_API_KEY: 'o',
    GEMINI_API_KEY: 'g',
    GEMINI_MODELS: 'gemini-3.5-flash',
    ANTHROPIC_API_KEY: 'a',
  }) as FailoverTextProvider;
  assert.equal(all.chain, 'openai → gemini → claude');
  assert.equal(
    (createTextProvider({ AI_PROVIDER: 'gemini', OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g', GEMINI_MODELS: 'gemini-3.5-flash' }) as FailoverTextProvider).chain,
    'gemini → openai',
  );
  assert.equal(
    (
      createTextProvider({
        AI_PROVIDERS: 'claude,gemini',
        GEMINI_API_KEY: 'g',
        GEMINI_MODELS: 'gemini-3.5-flash',
        ANTHROPIC_API_KEY: 'a',
      }) as FailoverTextProvider
    ).chain,
    'claude → gemini',
  );
  const solo = createTextProvider({ ANTHROPIC_API_KEY: 'a' });
  assert.equal(solo.name, 'claude');
  assert.equal(solo.model, 'claude-opus-5-5');
  assert.equal(createTextProvider({ AI_FAILOVER: 'false', OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g' }).name, 'openai');
  assert.throws(() => createTextProvider({ AI_PROVIDERS: 'openai,llama', OPENAI_API_KEY: 'o' }), /llama/);
  assert.throws(() => createTextProvider({ AI_STRATEGY: 'random', OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g' }), /AI_STRATEGY/);
});

test('Claude: JSON prompt through the SDK, refusals and API errors become plain reasons', async () => {
  let sent: Record<string, unknown> = {};
  let reply: Partial<Anthropic.Beta.BetaMessage> = { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"queries":["owls"]}', citations: null }] };
  const client = {
    beta: {
      messages: {
        create: async (body: Record<string, unknown>) => {
          sent = body;
          return reply;
        },
      },
    },
  } as unknown as Anthropic;
  const call = claudeJsonCall('k', 'claude-opus-5-5', { client });
  assert.equal(await call('Plan', 'owls'), '{"queries":["owls"]}');
  assert.equal(sent.model, 'claude-opus-5-5');
  assert.equal(sent.fallbacks, 'default');
  assert.match(String(sent.system), /JSON object only/);
  assert.match(JSON.stringify(sent.messages), /untrusted_input/);
  reply = { stop_reason: 'refusal', content: [] };
  await assert.rejects(call('a', 'b'), /declined/);
  const overloaded = new Anthropic.InternalServerError(
    529,
    { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
    'Overloaded',
    new Headers(),
  );
  assert.match(claudeErrorMessage(overloaded), /status 529: Claude is overloaded/);
  assert.equal(cooldownMs(new Error(claudeErrorMessage(overloaded))), 60_000);
  const broke = new Anthropic.BadRequestError(
    400,
    { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } },
    undefined,
    new Headers(),
  );
  assert.match(claudeErrorMessage(broke), /no credits left/);
  assert.equal(cooldownMs(new Error(claudeErrorMessage(broke))), 3_600_000);
});

test('Google AI Studio: every free model is its own step, so a used-up one hands over to the next', () => {
  const g = createTextProvider({ GEMINI_API_KEY: 'g' }) as FailoverTextProvider;
  assert.match(g.chain, /^gemini\/gemini-3\.5-flash-lite → gemini\/gemini-3\.5-flash → .*gemma-4-26b-a4b-it/);
  const mine = createTextProvider({
    OPENAI_API_KEY: 'o',
    GEMINI_API_KEY: 'g',
    GEMINI_MODEL: 'gemini-3.8-flash',
    GEMINI_MODELS: 'gemma-4-31b-it',
  }) as FailoverTextProvider;
  assert.equal(mine.chain, 'openai → gemini/gemini-3.8-flash → gemini/gemma-4-31b-it');
  assert.equal(createTextProvider({ GEMINI_API_KEY: 'g', GEMINI_MODELS: 'gemma-4-31b-it' }).model, 'gemma-4-31b-it');
  assert.equal(createTextProvider({ GEMINI_API_KEY: 'g', AI_FAILOVER: 'false' }).model, 'gemini-3.5-flash-lite');
  assert.equal(cooldownMs(new Error('Text AI request to x failed with status 404')), 24 * 3_600_000);
});

test("Gemma's <thought> notes before the JSON are dropped", () => {
  assert.deepEqual(parseJsonReply('<thought>The user said "hi". {not json}</thought>\n{"ok":true}'), { ok: true });
});
