import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { extractDocument, DocumentExtractionError, MAX_DOCUMENT_BYTES } from './extract-document.mjs';
import { parseFeedback } from './feedback-parser.mjs';
import { openImportStore } from './import-store.mjs';
import { getInsights, readInsightInput } from './insights.mjs';
import { testModelConnections } from './llm-providers.mjs';

const DEPARTMENTS = new Set(['it', 'core']);
const FACILITY_TOPICS = new Set(['fans', 'computers', 'facilities']);
const TOPICS = new Set([
  'teaching', 'pace', 'practice', 'support', 'notes', 'language', 'schedule', 'general', ...FACILITY_TOPICS,
]);
const TONES = { good: '+', bad: '-', mixed: '+-', campus: '-', neutral: '?' };
const SOURCE_LABELS = { pdf: 'Text PDF', docx: 'Word document', txt: 'Text document', md: 'Text document', paste: 'Pasted text' };
const MAX_PASTED_TEXT = 100_000;
const MAX_REVIEW_JSON = 2_000_000;
const MAX_PUBLISHED_BYTES = 350_000;
const DRAFT_TTL = 45 * 60 * 1_000;

class ImportError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function json(value, status = 200, headers = {}) {
  return Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}

function fail(status, code, message) {
  throw new ImportError(status, code, message);
}

function digest(value) {
  return createHash('sha256').update(value).digest();
}

function signatureFor(draft, token) {
  return createHmac('sha256', token).update('feedback-import-v1\n').update(JSON.stringify(draft)).digest('hex');
}

function checkAuthorization(request, token) {
  if (!token || token.length < 24) fail(503, 'import_not_configured', 'Feedback import access has not been configured.');
  const provided = request.headers.get('authorization')?.match(/^Bearer ([^\s]{1,256})$/i)?.[1];
  if (!provided || !timingSafeEqual(digest(provided), digest(token))) {
    fail(401, 'access_denied', 'Enter a valid management access code.');
  }
}

function department(value) {
  if (!DEPARTMENTS.has(value)) fail(400, 'department_required', 'Select the IT or Core Department.');
  return value;
}

function field(value, label, limit = 100) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > limit || /[\p{Cc}]/u.test(value)) {
    fail(400, 'invalid_metadata', `${label} must be a single line of at most ${limit} characters.`);
  }
  return value.trim().replace(/[ \t]+/g, ' ') || null;
}

function semesterField(value) {
  if (value == null || value === '') return null;
  const number = typeof value === 'number' ? value : /^\d{1,2}$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(number) || number < 1 || number > 12) {
    fail(400, 'invalid_semester', 'Enter a semester from 1 to 12, or leave it empty.');
  }
  return number;
}

function dateField(value) {
  if (value == null || value === '') return null;
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    fail(400, 'invalid_date', 'Enter a valid date, or leave it empty.');
  }
  return value;
}

async function readBody(request, limit) {
  if (Number(request.headers.get('content-length')) > limit) fail(413, 'body_too_large', 'The upload exceeds the allowed size.');
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'body_required', 'The request body is missing.');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        fail(413, 'body_too_large', 'The upload exceeds the allowed size.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

function categoryOf(tags) {
  if (tags.some((tag) => FACILITY_TOPICS.has(tag.slice(0, -1)) && tag.endsWith('-'))) return 'campus';
  const positive = tags.some((tag) => tag.endsWith('+'));
  const concern = tags.some((tag) => tag.endsWith('-'));
  if (positive && concern) return 'mixed';
  if (positive) return 'good';
  if (concern) return 'bad';
  return 'neutral';
}

function hasPersonalIdentifier(value) {
  return /[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i.test(value)
    || /\b(?:\+?91[\s-]?)?[6-9](?:[\s.-]?\d){9}\b/.test(value)
    || /\b[1-9][a-z]{2}\d{2}[a-z]{2}\d{3}\b/i.test(value)
    || /\b(?:roll\s*(?:no\.?|number)|student\s*id|registration\s*(?:no\.?|number)|usn)\s*[:#=-]?\s*[a-z0-9]{0,10}\d[a-z0-9]*/i.test(value)
    || /\b(?:my name is|student name|signed by)\s*[:=-]?\s*\p{Lu}[\p{L}.' -]{1,60}/u.test(value);
}

async function createDraft(request, token) {
  const type = request.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data\s*;/i.test(type)) fail(415, 'upload_format', 'Send the document using the upload form.');
  const bytes = await readBody(request, MAX_DOCUMENT_BYTES + 32_768);
  let form;
  try {
    form = await new Response(bytes, { headers: { 'Content-Type': type } }).formData();
  } catch {
    fail(400, 'invalid_upload', 'The upload could not be read. Choose the file again and retry.');
  }

  const defaults = {
    department: department(form.get('department')),
    trainer: field(form.get('trainer'), 'Trainer'),
    batch: field(form.get('batch'), 'Batch or section'),
    semester: semesterField(form.get('semester')),
    date: dateField(form.get('date')),
  };
  const file = form.get('file');
  const pasted = form.get('text');
  const hasFile = file instanceof File && Boolean(file.name);
  const hasPaste = typeof pasted === 'string' && Boolean(pasted.trim());
  if (hasFile === hasPaste) fail(400, 'choose_one_source', 'Choose one document or paste feedback text.');
  if (hasFile && file.size > MAX_DOCUMENT_BYTES) fail(413, 'file_too_large', 'Choose a document no larger than 3 MiB.');
  if (hasPaste && pasted.length > MAX_PASTED_TEXT) fail(413, 'text_too_large', 'Paste no more than 100,000 characters at a time.');

  const { format, pages } = hasFile
    ? await extractDocument({ filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })
    : { format: 'paste', pages: [{ page: 1, text: pasted }] };
  const canonicalPages = pages.map(({ text }) => text.normalize('NFC').replace(/\r\n?/g, '\n').trim());
  const id = digest(JSON.stringify({ ...defaults, pages: canonicalPages })).toString('hex');
  const source = `${SOURCE_LABELS[format]} · Import ${id.slice(0, 12)}`;
  let result;
  try {
    result = parseFeedback(hasFile ? pages : pasted, { ...defaults, source });
  } catch (error) {
    if (error instanceof RangeError) fail(422, 'document_limit', error.message);
    throw error;
  }
  if (!result.records.length) fail(422, 'no_feedback_found', 'No feedback comments were found. Check the document text or paste the comments directly.');

  const warnings = [...(result.warnings ?? [])];
  const emptyPages = format === 'pdf' ? pages.filter(({ text }) => !text.trim()).map(({ page }) => page) : [];
  if (emptyPages.length) warnings.push(`No selectable text on PDF ${emptyPages.length === 1 ? 'page' : 'pages'} ${emptyPages.join(', ')}.`);
  const hasSourcePages = format === 'pdf' || (format === 'paste' && result.records.some(({ page }) => page > 1));
  const records = result.records.map((record, index) => {
    const cuts = [0, ...(result.pointCuts[record.id] ?? []), record.comment.length];
    const points = cuts.slice(1).map((end, position) => {
      const tags = result.pointTopics[record.id]?.[position] ?? result.tags[record.id] ?? ['general?'];
      return { text: record.comment.slice(cuts[position], end).trim(), end, category: categoryOf(tags), tags };
    });
    const reviewId = `${id.slice(0, 24)}-${index + 1}`;
    return {
      id: reviewId,
      trainer: record.trainer ?? null,
      batch: record.batch ?? null,
      semester: record.semester ?? null,
      date: record.date ?? null,
      program: record.program && !hasPersonalIdentifier(record.program) ? record.program : null,
      page: hasSourcePages ? record.page : null,
      entry: record.entry,
      comment: record.comment,
      readability: record.readability ?? 'clear',
      points,
      containsPersonalIdentifier: hasPersonalIdentifier(record.comment),
    };
  });
  if (records.some((record) => record.containsPersonalIdentifier)) {
    warnings.push('Some comments may contain personal information. Exclude those entries before publishing.');
  }
  const draft = { version: 1, id, department: defaults.department, source, expiresAt: Date.now() + DRAFT_TTL, records };
  if (Buffer.byteLength(JSON.stringify(draft)) > MAX_REVIEW_JSON * 0.85) {
    fail(422, 'draft_too_large', 'This document produced a large draft. Split the document into smaller imports.');
  }
  return json({ draft, signature: signatureFor(draft, token), warnings });
}

function applyPointEdits(record, edits) {
  if (edits === undefined) return record.points.map(({ tags }) => tags);
  if (!Array.isArray(edits) || edits.length > record.points.length) fail(400, 'invalid_review', 'A point edit is invalid.');
  const reviewed = new Map();
  for (const edit of edits) {
    if (!edit || !Number.isInteger(edit.index) || !record.points[edit.index] || reviewed.has(edit.index)
      || !Object.hasOwn(TONES, edit.category) || !TOPICS.has(edit.topic)) {
      fail(400, 'invalid_review', 'Select a valid category and topic for each edited point.');
    }
    const isFacility = FACILITY_TOPICS.has(edit.topic);
    if ((edit.category === 'campus' && !isFacility) || (isFacility && ['bad', 'mixed'].includes(edit.category))) {
      fail(400, 'invalid_facility_review', 'Use Infrastructure for a college facility concern, or select a teaching topic.');
    }
    reviewed.set(edit.index, [...TONES[edit.category]].map((tone) => `${edit.topic}${tone}`));
  }
  return record.points.map(({ tags }, index) => reviewed.get(index) ?? tags);
}

function approveDraft(draft, edits) {
  if (!Array.isArray(edits) || edits.length > draft.records.length) fail(400, 'invalid_review', 'The review edits are invalid.');
  const inputRecords = new Map(draft.records.map((record) => [record.id, record]));
  const changes = new Map();
  for (const edit of edits) {
    if (!edit || !inputRecords.has(edit.id) || changes.has(edit.id)) fail(400, 'invalid_review', 'A reviewed comment is invalid.');
    changes.set(edit.id, edit);
  }

  const records = [];
  const pointCuts = {};
  const pointTopics = {};
  let pointCount = 0;
  for (const record of draft.records) {
    const edit = changes.get(record.id) ?? {};
    if (edit.exclude === true) continue;
    if (record.containsPersonalIdentifier) {
      fail(422, 'personal_information', `Exclude the comment containing possible personal information at entry ${record.entry}.`);
    }
    const value = (name) => Object.hasOwn(edit, name) ? edit[name] : record[name];
    const trainer = field(value('trainer'), 'Trainer');
    const batch = field(value('batch'), 'Batch or section');
    if (!trainer || !batch) fail(422, 'missing_metadata', `Confirm the trainer and batch or section for entry ${record.entry}.`);
    if (hasPersonalIdentifier(trainer) || hasPersonalIdentifier(batch)) {
      fail(422, 'personal_information', 'Enter a trainer name and batch label without student contact information.');
    }
    records.push({
      id: record.id, trainer, batch,
      semester: semesterField(value('semester')), date: dateField(value('date')), program: record.program,
      source: draft.source, page: record.page, entry: record.entry, comment: record.comment, readability: record.readability,
    });
    pointCuts[record.id] = record.points.slice(0, -1).map(({ end }) => end);
    pointTopics[record.id] = applyPointEdits(record, edit.points);
    pointCount += record.points.length;
  }
  if (!records.length) fail(422, 'empty_review', 'Keep at least one approved feedback comment to publish.');
  return {
    id: draft.id, department: draft.department, source: draft.source, publishedAt: new Date().toISOString(),
    recordCount: records.length, pointCount, records, pointCuts, pointTopics,
  };
}

async function publishDraft(request, token, store) {
  if (!store) fail(503, 'storage_unavailable', 'Publishing storage is not configured. Try again after it is connected.');
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    fail(415, 'publish_format', 'Send your reviewed feedback using the publish form.');
  }
  const bytes = await readBody(request, MAX_REVIEW_JSON);
  let body;
  try {
    body = JSON.parse(bytes);
  } catch {
    fail(400, 'invalid_review', 'The reviewed feedback could not be read.');
  }
  const { confirmed, draft, signature, edits = [] } = body ?? {};
  if (confirmed !== true) fail(400, 'confirmation_required', 'Confirm the comments are approved for dashboard viewing.');
  if (!draft || draft.version !== 1 || typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)
    || !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(signatureFor(draft, token), 'hex'))) {
    fail(400, 'invalid_draft', 'The draft was changed or could not be verified. Extract the source again.');
  }
  if (draft.expiresAt < Date.now()) fail(410, 'expired_draft', 'This review expired. Extract the document again to continue.');
  const approved = approveDraft(draft, edits);
  if (Buffer.byteLength(JSON.stringify(approved)) > MAX_PUBLISHED_BYTES) {
    fail(422, 'import_too_large', 'The approved feedback is too large for one import. Split the source and try again.');
  }
  const { bundle, duplicate } = await store.save(approved);
  return json({
    department: bundle.department, recordCount: bundle.recordCount, pointCount: bundle.pointCount,
    revision: bundle.id.slice(0, 12), duplicate,
  }, duplicate ? 200 : 201);
}

export async function handleFeedbackRequest(request, env = process.env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '');
  const action = path === '/api/feedback' ? url.searchParams.get('action') : null;
  try {
    if (action === 'list') {
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405, { Allow: 'GET' });
      const selected = department(url.searchParams.get('department'));
      const cursor = url.searchParams.get('cursor') ?? undefined;
      if (cursor && (cursor.length > 2048 || /[\p{Cc}]/u.test(cursor))) fail(400, 'invalid_cursor', 'Invalid page cursor.');
      const store = openImportStore(env);
      if (!store) return json({ bundles: [], cursor: null });
      // Approved batches are added infrequently. A short shared cache keeps storage reads independent of dashboard traffic.
      const page = await store.page(selected, cursor);
      return json(page, 200, { 'Cache-Control': 'public, max-age=0', 'Vercel-CDN-Cache-Control': 'max-age=15' });
    }
    if (!['preview', 'publish', 'insights', 'providers'].includes(action)) return json({ error: 'Feedback endpoint not found.' }, 404);
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405, { Allow: 'POST' });
    const token = env.FEEDBACK_ADMIN_TOKEN;
    checkAuthorization(request, token);
    if (action === 'insights' || action === 'providers') {
      const bytes = await readBody(request, action === 'insights' ? 32_768 : 256);
      let payload;
      try {
        payload = JSON.parse(bytes);
      } catch {
        fail(400, 'invalid_request', 'The request could not be read.');
      }
      if (action === 'providers') return json({ providers: await testModelConnections(env, { probe: payload?.probe === true }) });
      const input = readInsightInput(payload);
      if (!input) fail(400, 'invalid_insights', 'Enter a question and select a valid analysis scope.');
      return json(await getInsights(input, env));
    }
    return action === 'preview' ? await createDraft(request, token) : await publishDraft(request, token, openImportStore(env));
  } catch (error) {
    if (error instanceof ImportError || error instanceof DocumentExtractionError) {
      return json({ error: error.message, code: error.code }, error.statusCode);
    }
    console.error('Feedback service failure', { action, type: error?.name, code: error?.code });
    return json({ error: 'The feedback service is temporarily unavailable. Please retry.', code: 'service_unavailable' }, 503);
  }
}
