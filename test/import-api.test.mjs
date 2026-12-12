import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { handleFeedbackRequest } from '../server/import-api.mjs';

const origin = 'http://localhost';
const token = 'fixture-management-access-code-unique';
const sample = [
  'Trainer: Test Trainer',
  'Section: CSE A',
  'Semester: 3',
  '1. The trainer explains topics clearly.',
  '2. The lab fans are not working.',
  '3. We used Notepad.',
].join('\n');

async function setup(t) {
  const folder = await mkdtemp(join(tmpdir(), 'feedback-import-test-'));
  t.after(() => rm(folder, { force: true, recursive: true }));
  const env = { FEEDBACK_ADMIN_TOKEN: token, FEEDBACK_STORAGE_DIR: folder };
  return (path, options) => handleFeedbackRequest(new Request(origin + path, options), env);
}

function preview(text, department = 'core', auth = token) {
  const body = new FormData();
  body.set('department', department);
  body.set('text', text);
  const headers = auth ? { Authorization: `Bearer ${auth}` } : {};
  return { method: 'POST', body, headers };
}

function publish(draft, signature, edits, confirmed = true) {
  return {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ draft, signature, edits, confirmed }),
  };
}

test('authorizes file extraction, reviews real categories, saves once, and reads only the selected department', async (t) => {
  const request = await setup(t);
  const route = '/api/feedback/?action=preview';
  assert.equal((await request(route, preview(sample, 'core', ''))).status, 401);
  const form = new FormData();
  form.set('department', 'core');
  form.set('file', new File([sample], 'private-name.txt'));
  const response = await request(route, { method: 'POST', body: form, headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  const { draft, signature } = await response.json();
  assert.equal(draft.records.length, 3);
  assert.match(draft.source, /^Text document · Import /);
  assert.equal(draft.records[0].batch, 'CSE A');
  assert.deepEqual(draft.records.flatMap(({ points }) => points.map(({ category }) => category)), ['good', 'campus', 'neutral']);
  assert.equal(draft.records[0].page, null);
  assert.equal((await (await request('/api/feedback/?action=list&department=core')).json()).bundles.length, 0);

  const path = '/api/feedback/?action=publish';
  assert.equal((await request(path, publish(draft, signature, [], false))).status, 400);
  const tampered = structuredClone(draft);
  tampered.records[0].comment = 'An edited source comment.';
  assert.equal((await request(path, publish(tampered, signature, []))).status, 400);
  const edits = [
    { id: draft.records[0].id, trainer: 'Trainer Reviewed', points: [{ index: 0, category: 'good', topic: 'examples' }] },
  ];
  assert.equal((await request(path, publish(draft, signature, edits))).status, 400);
  edits[0].points[0].topic = 'practice';
  const published = await Promise.all([request(path, publish(draft, signature, edits)), request(path, publish(draft, signature, edits))]);
  assert.deepEqual(published.map((result) => result.status).sort(), [200, 201]);
  const reports = await Promise.all(published.map((result) => result.json()));
  assert.equal(reports.filter((item) => item.duplicate).length, 1);
  assert.ok(reports.every((item) => item.recordCount === 3 && item.pointCount === 3));
  assert.ok(reports.every((item) => /^[a-f0-9]{12}$/.test(item.revision)));
  const core = await (await request('/api/feedback/?action=list&department=core')).json();
  assert.equal(core.bundles.length, 1);
  const [bundle] = core.bundles;
  assert.equal(bundle.records[0].trainer, 'Trainer Reviewed');
  assert.equal(bundle.records[0].comment, draft.records[0].comment);
  assert.deepEqual(bundle.pointTopics[bundle.records[0].id], [['practice+']]);
  assert.equal((await (await request('/api/feedback/?action=list&department=it')).json()).bundles.length, 0);
});

test('blocks identifiers and missing metadata until the reviewer resolves or excludes entries', async (t) => {
  const request = await setup(t);
  const source = 'The trainer explains topics clearly.\n\nThe feedback should be sent to review@example.com.';
  const extracted = await request('/api/feedback/?action=preview', preview(source, 'it'));
  assert.equal(extracted.status, 200);
  const { draft, signature } = await extracted.json();
  assert.equal(draft.records.length, 2);
  const path = '/api/feedback/?action=publish';
  const missing = await request(path, publish(draft, signature, []));
  assert.equal((await missing.json()).code, 'missing_metadata');
  const edits = draft.records.map(({ id }) => ({ id, trainer: 'Test Trainer', batch: 'CSE A' }));
  const identifier = await request(path, publish(draft, signature, edits));
  assert.equal((await identifier.json()).code, 'personal_information');
  edits[1].exclude = true;
  const response = await request(path, publish(draft, signature, edits));
  assert.equal(response.status, 201);
  assert.equal((await response.json()).recordCount, 1);
  const approved = await (await request('/api/feedback/?action=list&department=it')).text();
  assert.doesNotMatch(approved, /review@example\.com/);
});
