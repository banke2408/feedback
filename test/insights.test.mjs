import assert from 'node:assert/strict';
import test from 'node:test';
import { flattenFeedback, scenarioText, summarizeFeedback } from '../server/insight-data.mjs';
import { getInsights, readInsightInput } from '../server/insights.mjs';
import { testModelConnections } from '../server/llm-providers.mjs';
import { handleFeedbackRequest } from '../server/import-api.mjs';

const input = { department: 'core', mode: 'review', question: 'How is Trainer Test doing?', trainer: '' };
const records = [
  { id: 'a', trainer: 'Trainer Test', batch: 'Sample', date: '2026-12-01', comment: 'The fans are broken. The trainer explains clearly.' },
  { id: 'b', trainer: 'Trainer Test', batch: 'Sample', date: '2026-12-03', comment: 'Trainer Test uses exercises. Contact student@example.test.' },
];
const points = flattenFeedback('core', { records }, { a: [20] }, { a: [['fans-'], ['teaching+']], b: [['practice+']] });
const json = (value) => Response.json(value);
const answer = JSON.stringify({ answer: 'Consider repairing the fans.', steps: ['Inspect classroom fans.'], citations: ['E1', 'E999'] });

test('the baseline question can only use valid departments and bounded text', () => {
  assert.deepEqual(readInsightInput(input), input);
  assert.equal(readInsightInput({ ...input, department: 'unknown' }), null);
  assert.equal(readInsightInput({ ...input, question: 'a'.repeat(601) }), null);
  assert.equal(readInsightInput({ ...input, mode: 'ask', question: '' }), null);
});

test('computes exact counts and withholds projections from sparse dates', async () => {
  const result = await getInsights(input, {}, { load: async () => points, send: () => assert.fail('No provider request expected') });
  assert.equal(result.total, 3);
  assert.deepEqual(result.counts, { good: 2, mixed: 0, bad: 0, campus: 1, neutral: 0 });
  assert.equal(result.status, 'setup_required');
  assert.match(result.scenario, /too little/);
  assert.equal(summarizeFeedback(points, ' trainer TEST ').total, 3);
});

test('returns a conditional scenario when both time windows have coverage', () => {
  const dates = ['2026-11-16', '2026-11-20', '2026-12-04', '2026-12-06'];
  const dataset = dates.flatMap((date, i) => Array.from({ length: 15 }, () => ({
    date, category: i % 2 === 0 ? 'good' : 'campus', tags: [], trainer: 'Member',
  })));
  const { trend } = summarizeFeedback(dataset);
  assert.equal(trend.recentCount, 30);
  assert.equal(trend.previousCount, 30);
  assert.match(scenarioText(trend), /50 of the next 100/);
});

test('routes provider work separately, redacts context, and drops unknown citations', async () => {
  const env = { GEMINI_API_KEY: 'test-google', OPENAI_API_KEY: 'test-openai' };
  const called = [];
  const options = {
    load: async () => points,
    send: async (url, config) => {
      called.push(url);
      assert.doesNotMatch(config.body, /student@example\.test|Trainer Test/);
      assert.match(config.body, /E1/);
      return url.includes('googleapis') ? json({ candidates: [{ content: { parts: [{ text: answer }] } }] })
        : json({ output: [{ content: [{ type: 'output_text', text: answer }] }] });
    },
  };
  for (const mode of ['review', 'ask', 'trend']) {
    const result = await getInsights({ ...input, mode }, env, options);
    assert.equal(result.status, 'ai');
    assert.deepEqual(result.citations, ['E1']);
  }
  assert.match(called[0], /googleapis/);
  assert.ok(called.slice(1).every((url) => url === 'https://api.openai.com/v1/responses'));
  const fallback = await getInsights(input, env, { ...options, send: async () => json({ error: 'private' }) });
  assert.equal(fallback.status, 'provider_unavailable');
  assert.equal(fallback.total, 3);
});

test('insights route requires management authorization before reading feedback', async () => {
  const response = await handleFeedbackRequest(new Request('http://localhost/api/feedback/?action=insights', {
    method: 'POST', body: JSON.stringify(input),
  }), { FEEDBACK_ADMIN_TOKEN: 'example-access-code-for-a-test' });
  assert.equal(response.status, 401);
});

test('chat provides dashboard help and uses conversation context on follow-up questions', async () => {
  const scoped = [...points, { ...points[0], trainer: 'Another Trainer' }];
  const options = { load: async () => scoped };
  const chat = readInsightInput({
    department: 'core', mode: 'chat', provider: 'auto', question: 'What about their pace?',
    history: [{ role: 'user', text: 'Review Trainer Test' }, { role: 'assistant', text: 'Three points.' }],
  });
  const result = await getInsights(chat, {}, options);
  assert.equal(result.scope.trainer, 'Trainer Test');
  assert.equal(result.total, 3);
  const help = await getInsights({ ...chat, question: 'How do I upload a scanned PDF?' }, {}, options);
  assert.equal(help.support.path, '/upload/');
  assert.match(help.answer, /OCR/);
  assert.equal(readInsightInput({ ...chat, history: [{ role: 'assistant', text: 'Invalid history' }] }), null);
});

test('connection checks distinguish missing keys, key rejection and successful generation', async () => {
  const env = { GEMINI_API_KEY: 'gemini-fixture', OPENAI_API_KEY: 'openai-fixture' };
  const pending = await testModelConnections(env, { send: () => assert.fail('Checking presence does not call providers') });
  assert.deepEqual(pending.map(({ state }) => state), ['configured', 'configured']);
  const check = await testModelConnections(env, { probe: true, send: async (url, request) => {
    assert.doesNotMatch(request.body, /student@|Trainer Test/);
    return url.includes('googleapis')
      ? Response.json({ error: { details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 400 })
      : json({ output: [{ content: [{ type: 'output_text', text: answer }] }] });
  } });
  assert.deepEqual(check.map(({ state }) => state), ['credentials_rejected', 'connected']);
  assert.doesNotMatch(JSON.stringify(check), /fixture/);
  assert.deepEqual((await testModelConnections({})).map(({ state }) => state), ['not_configured', 'not_configured']);
});

test('chat falls back to the other configured provider in Auto mode', async () => {
  const env = { GEMINI_API_KEY: 'gemini-fixture', OPENAI_API_KEY: 'openai-fixture' };
  const result = await getInsights({ ...input, mode: 'chat', provider: 'auto' }, env, {
    load: async () => points,
    send: async (url) => url.includes('openai.com')
      ? Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 })
      : json({ candidates: [{ content: { parts: [{ text: answer }] } }] }),
  });
  assert.equal(result.status, 'ai');
  assert.equal(result.provider, 'Gemini');
  assert.deepEqual(result.attempts, [{ provider: 'OpenAI', state: 'quota_exhausted' }]);
});
