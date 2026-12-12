import assert from 'node:assert/strict';
import test from 'node:test';
import { queryFeedback, verifiedFeedbackAnswer } from '../server/feedback-query.mjs';
import { getInsights } from '../server/insights.mjs';

const p = (department, trainer, batch, semester, category, tags, responseId, program = null) => ({
  department, trainer, batch, semester, category, tags, responseId, program,
  date: '2026-12-02', text: 'Sample feedback excerpt.',
});
const points = [
  p('it', 'Trainer One', 'CSE D', 1, 'good', ['teaching+'], 'a'),
  p('it', 'Trainer One', 'CSE D', 1, 'bad', ['pace-'], 'a'),
  p('it', 'Trainer Two', 'CSE D', 3, 'campus', ['computers-'], 'b'),
  p('it', 'Trainer Two', 'CSE D', 3, 'bad', ['notes-'], 'b'),
  p('it', 'Trainer Two', 'IT A', 1, 'bad', ['pace-', 'notes-'], 'c'),
  p('core', 'Trainer Three', 'CCT A', 5, 'good', ['teaching+'], 'a', 'Technical Drawing'),
];

test('finds actual trainer, section and semester rows even for shared section labels', () => {
  const query = queryFeedback(points, { question: 'Who handles CSE-D?' });
  const result = verifiedFeedbackAnswer('Who handles CSE-D?', query);
  assert.equal(query.points.length, 4);
  assert.deepEqual(result.table.rows.map(({ link }) => [link.trainer, link.batch, link.semester]), [
    ['Trainer One', 'CSE D', 1], ['Trainer Two', 'CSE D', 3],
  ]);
  assert.match(result.answer, /CSE D · Sem 3: Trainer Two/);
  const scoped = queryFeedback(points, { question: 'Who handles CSE section D in semester III?' });
  assert.equal(scoped.groups[0].trainer, 'Trainer Two');
  assert.equal(scoped.points.length, 2);
  assert.equal(queryFeedback(points, { question: 'Compare CSE D in semesters 1 and 3' }).points.length, 4);
});

test('handles abbreviations, ambiguous section letters, and unrecorded labels', () => {
  assert.equal(queryFeedback(points, { question: 'Who handles section A?' }).groups.length, 2);
  assert.equal(queryFeedback(points, { question: 'Who handles section A in CCT?' }).groups[0].trainer, 'Trainer Three');
  assert.equal(queryFeedback(points, { question: 'Who taught Technical Drawing?' }).groups[0].batch, 'CCT A');
  const miss = queryFeedback(points, { question: 'Who handles CSE Z?' });
  assert.match(verifiedFeedbackAnswer('Who handles CSE Z?', miss).answer, /No published feedback/);
});

test('counts distinct originals and separates topic concerns from overall category totals', () => {
  const original = 'How many original responses for CSE D?';
  assert.match(verifiedFeedbackAnswer(original, queryFeedback(points, { question: original })).answer, /2 original responses/);
  const concern = 'Which section had the most pace complaints?';
  const ranked = verifiedFeedbackAnswer(concern, queryFeedback(points, { question: concern }));
  assert.match(ranked.answer, /1 training concern about pace and syllabus each/);
  assert.deepEqual(ranked.table.rows.slice(0, 2).map(({ link }) => link.batch), ['CSE D', 'IT A']);
  const hardware = 'How many computer issues in CSE D?';
  assert.match(verifiedFeedbackAnswer(hardware, queryFeedback(points, { question: hardware })).answer, /1 concern point about PCs and monitors/);
});

test('carries section context forward and answers exact lookup without calling a model', async () => {
  const result = await getInsights({
    department: 'it', mode: 'chat', question: 'What about semester 3?', trainer: '',
    history: [{ role: 'user', text: 'Who handles CSE D?' }, { role: 'assistant', text: 'Two records.' }],
  }, { GEMINI_API_KEY: 'fixture' }, { load: async () => points.filter((point) => point.department === 'it'), send: () => assert.fail('No model call expected') });
  assert.equal(result.status, 'verified');
  assert.equal(result.total, 2);
  assert.equal(result.table.rows[0].link.trainer, 'Trainer Two');
});

test('sends verified scoped groups and counts to the model for an analytical answer', async () => {
  const result = await getInsights({
    department: 'it', mode: 'chat', question: 'Summarize the feedback for CSE D semester 3.', trainer: '',
  }, { GEMINI_API_KEY: 'fixture' }, {
    load: async () => points.filter((point) => point.department === 'it'),
    send: async (url, config) => {
      const data = JSON.parse(JSON.parse(config.body).contents[0].parts[0].text);
      assert.equal(data.database.matches, 1);
      assert.deepEqual(data.counts, { good: 0, mixed: 0, bad: 1, campus: 1, neutral: 0 });
      assert.equal(data.database.groups[0].semester, 3);
      assert.match(data.database.groups[0].trainer, /^Trainer \d+$/);
      return Response.json({ candidates: [{ content: { parts: [
        { text: JSON.stringify({ answer: 'Check the lab computers.', steps: [], citations: ['E1'] }) },
      ] } }] });
    },
  });
  assert.equal(result.status, 'ai');
  assert.equal(result.total, 2);
});
