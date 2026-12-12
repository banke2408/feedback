import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { openImportStore } from './import-store.mjs';

const baseline = {
  it: ['feedback-data.js', 'feedback-points.js', 'feedback-topics.js', 'feedback-point-topics.js'],
  core: ['core/core-feedback.js'],
};
const facility = new Set(['fans', 'computers', 'facilities']);
export const topicLabels = {
  teaching: 'Teaching and clarity', pace: 'Pace and syllabus', practice: 'Practice and examples',
  support: 'Learner support', notes: 'Notes and materials', language: 'Language of instruction',
  fans: 'Fans and cooling', computers: 'PCs and monitors', facilities: 'Other facilities and Wi-Fi',
  schedule: 'Scheduling', general: 'General feedback',
};
const zeroCounts = () => ({ good: 0, mixed: 0, bad: 0, campus: 0, neutral: 0 });
const day = 86_400_000;
const baselineCache = new Map();

function category(tags) {
  if (tags.some((tag) => tag.endsWith('-') && facility.has(tag.slice(0, -1)))) return 'campus';
  const plus = tags.some((tag) => tag.endsWith('+'));
  const minus = tags.some((tag) => tag.endsWith('-'));
  if (plus && minus) return 'mixed';
  if (plus) return 'good';
  if (minus) return 'bad';
  return 'neutral';
}

export function flattenFeedback(department, dataset, cuts = {}, topics = {}, reviewed = {}) {
  return dataset.records.flatMap((record) => {
    const offsets = [0, ...(cuts[record.id] ?? []), record.comment.length];
    return offsets.slice(1).map((end, i) => {
      const tags = topics[record.id]?.[i] ?? reviewed[record.id] ?? [];
      return {
        department, trainer: record.trainer, batch: record.batch, semester: record.semester ?? null,
        responseId: record.id,
        program: record.program ?? null, date: record.date,
        page: record.page, entry: record.entry, source: record.source?.split(/[\\/]/).at(-1),
        text: record.comment.slice(offsets[i], end).trim(), tags, category: category(tags),
      };
    });
  });
}

async function loadBaseline(department) {
  const context = { window: {} };
  const files = await Promise.all(baseline[department].map((file) => readFile(resolve('dist', file), 'utf8')
    .catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    })));
  if (files.every((file) => file === null)) return [];
  if (files.some((file) => file === null)) throw new Error('Baseline data is incomplete');
  // These scripts are deployment assets. User uploads are parsed as data before storage.
  for (const script of files) runInNewContext(script, context, { timeout: 500, contextCodeGeneration: { strings: false, wasm: false } });
  const data = context.window;
  return flattenFeedback(department, data.feedbackData, data.feedbackPointCuts, data.feedbackPointTopics, data.feedbackTopics?.tags);
}

async function loadDepartment(department, store) {
  if (!baselineCache.has(department)) {
    baselineCache.set(department, loadBaseline(department).catch((error) => {
      baselineCache.delete(department);
      throw error;
    }));
  }
  const points = [...await baselineCache.get(department)];
  if (!store) return points;
  const seen = new Set();
  const cursors = new Set();
  let cursor;
  do {
    const page = await store.page(department, cursor);
    for (const bundle of page.bundles) {
      if (seen.has(bundle.id)) continue;
      seen.add(bundle.id);
      points.push(...flattenFeedback(department, bundle, bundle.pointCuts, bundle.pointTopics));
    }
    if (points.length > 50_000) throw new Error('Feedback exceeds the analysis capacity');
    cursor = page.cursor;
    if (cursor && cursors.has(cursor)) throw new Error('Storage returned the same feedback page twice');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return points;
}

export async function loadInsightPoints(department, env) {
  const store = openImportStore(env);
  const departments = department === 'all' ? ['it', 'core'] : [department];
  return (await Promise.all(departments.map((key) => loadDepartment(key, store)))).flat();
}

function rate(points) {
  return Math.round(100 * points.filter(({ category }) => category === 'campus' || category === 'bad' || category === 'mixed').length / points.length);
}

function trends(points) {
  const dated = points.filter(({ date }) => /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && Number.isFinite(Date.parse(date)));
  const weeks = new Map();
  for (const point of dated) {
    const date = new Date(point.date);
    const monday = new Date(+date - ((date.getUTCDay() + 6) % 7) * day).toISOString().slice(0, 10);
    if (!weeks.has(monday)) weeks.set(monday, zeroCounts());
    weeks.get(monday)[point.category] += 1;
  }
  const series = [...weeks].sort(([a], [b]) => a.localeCompare(b)).slice(-8).map(([week, counts]) => ({
    week, count: Object.values(counts).reduce((sum, n) => sum + n, 0), ...counts,
  }));
  const latest = dated.reduce((max, point) => Math.max(max, Date.parse(point.date)), -Infinity);
  const recent = dated.filter(({ date }) => Date.parse(date) > latest - 14 * day);
  const previous = dated.filter(({ date }) => Date.parse(date) <= latest - 14 * day && Date.parse(date) > latest - 28 * day);
  const supported = [recent, previous].every((period) => period.length >= 20 && new Set(period.map(({ date }) => date)).size >= 2);
  return {
    series, dated: dated.length, recorded: points.length,
    recentCount: recent.length, previousCount: previous.length,
    recentRate: supported ? rate(recent) : null, previousRate: supported ? rate(previous) : null,
    latest: dated.length ? new Date(latest).toISOString().slice(0, 10) : null,
  };
}

function summarizeTopics(points) {
  const counts = new Map();
  for (const point of points) {
    const topics = new Set(point.tags.filter((tag) => tag.endsWith('-')).map((tag) => tag.slice(0, -1)));
    for (const topic of topics) {
      if (point.category === 'campus' && !facility.has(topic)) continue;
      counts.set(topic, (counts.get(topic) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([topic, count]) => ({ topic, label: topicLabels[topic] ?? topic, count }));
}

export function summarizeFeedback(all, trainer = '') {
  const normalized = (value) => String(value ?? '').normalize('NFC').trim().toLowerCase();
  const points = trainer ? all.filter((point) => normalized(point.trainer) === normalized(trainer)) : all;
  const counts = zeroCounts();
  for (const point of points) counts[point.category] += 1;
  return {
    points, counts, total: points.length, topics: summarizeTopics(points), trend: trends(points),
    trainers: [...new Map(all.map(({ trainer }) => [normalized(trainer), trainer])).values()].filter(Boolean).sort((a, b) => a.localeCompare(b)),
  };
}

const focusPatterns = [
  [/fan|cool|airflow|heat/, 'fans'], [/\bpc\b|computer|monitor|keyboard|hardware/, 'computers'],
  [/infrastructure|classroom|wi-fi|internet|facilit/, 'facilities'], [/note|material|handout/, 'notes'],
  [/language|english|kannada|hindi/, 'language'], [/pace|syllabus|speed/, 'pace'],
  [/practi|example|exercise/, 'practice'], [/teach|explain|clarity/, 'teaching'],
];

export function selectEvidence(points, question, mode, context = '') {
  const query = question.toLowerCase();
  const focus = new Set(focusPatterns.filter(([pattern]) => pattern.test(query)).map(([, topic]) => topic));
  if (/infrastructure|physical facilit/.test(query)) {
    for (const topic of facility) focus.add(topic);
  }
  const priorFocus = new Set(focusPatterns.filter(([pattern]) => pattern.test(context.toLowerCase())).map(([, topic]) => topic));
  const words = new Set(query.match(/[\p{L}\p{N}]{4,}/gu)?.filter((word) => !['what', 'which', 'that', 'this', 'with', 'from', 'about', 'feedback', 'points'].includes(word)) ?? []);
  const priority = /improv|problem|issue|concern|priorit|fix|negative/.test(query) || mode === 'review';
  const praise = /praise|positive|strength|well/.test(query);
  const ranked = points.filter((point) => point.text).map((point) => {
    const wordsInPoint = new Set(point.text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
    const topicMatch = point.tags.some((tag) => focus.has(tag.slice(0, -1)));
    let score = topicMatch ? 8 : point.tags.some((tag) => priorFocus.has(tag.slice(0, -1))) ? 2 : 0;
    for (const word of words) if (wordsInPoint.has(word)) score += 2;
    if (priority && ['bad', 'mixed', 'campus'].includes(point.category)) score += 3;
    if (praise && point.category === 'good') score += 3;
    return { point, score };
  }).sort((a, b) => b.score - a.score || (b.point.date ?? '').localeCompare(a.point.date ?? ''));
  const selected = [];
  const texts = new Set();
  for (const { point } of ranked) {
    const unique = point.text.normalize('NFC').trim().toLowerCase();
    if (texts.has(unique)) continue;
    selected.push({ ...point, id: 'E' + (selected.length + 1) });
    texts.add(unique);
    if (selected.length === 10) break;
  }
  return selected;
}

export function scenarioText(trend) {
  if (trend.recentRate === null) {
    return 'There is too little comparable dated feedback for a projection. Two consecutive 14-day windows each need at least 20 points across two dates.';
  }
  return `At the recent rate, about ${trend.recentRate} of the next 100 feedback points would raise a training or facility concern, if the intake is similar. The preceding window recorded ${trend.previousRate} per 100.`;
}
