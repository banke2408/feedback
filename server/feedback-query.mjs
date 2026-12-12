import { DatabaseSync } from 'node:sqlite';

const roman = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
const fields = ['good', 'mixed', 'bad', 'campus', 'neutral'];
const deptLabel = { it: 'IT', core: 'Core' };

export function feedbackKey(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function regex(text) {
  return text.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&');
}

function semesterNumber(value) {
  return Object.hasOwn(roman, value) ? roman[value] : Number(value) >= 1 && Number(value) <= 12 ? Number(value) : null;
}

function requestedSemesters(text) {
  const values = [];
  for (const match of text.matchAll(/\b(?:sem|semesters?) (\d{1,2}|[ivx]{1,4})\b(?: (?:and|or) (\d{1,2}|[ivx]{1,4})\b)?/g)) {
    values.push(match[1], match[2]);
  }
  for (const match of text.matchAll(/\b(\d{1,2}|[ivx]{1,4})(?:st|nd|rd|th)? (?:sem|semesters?)\b/g)) values.push(match[1]);
  return [...new Set(values.map(semesterNumber).filter(Boolean))];
}

function pickLabels(text, keys, batch = false) {
  const spans = [];
  for (const key of keys) {
    if (!key) continue;
    const words = key.split(' ').map(regex);
    const pattern = batch && words.length === 2 && words[1].length === 1
      ? words.join(' (?:section |batch )?') : regex(key);
    for (const match of text.matchAll(new RegExp('(?<!\\S)' + pattern + '(?!\\S)', 'g'))) {
      spans.push({ key, start: match.index, end: match.index + match[0].length });
    }
  }
  spans.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const accepted = [];
  for (const span of spans) {
    if (!accepted.some(({ start, end }) => span.start < end && span.end > start)) accepted.push(span);
  }
  return [...new Set(accepted.map(({ key }) => key))];
}

function scopeTerms(question, catalog) {
  const text = feedbackKey(question);
  const batchKeys = [...new Set(catalog.map(({ batch }) => feedbackKey(batch)))];
  const programKeys = [...new Set(catalog.map(({ program }) => feedbackKey(program)).filter((key) => key && key.length > 3))];
  const matchedBatches = pickLabels(text, batchKeys, true);
  let unmatched = false;
  if (!matchedBatches.length) {
    for (const result of text.matchAll(/\b(?:section|batch) ([a-z]|\d{1,2})\b/g)) {
      const letter = result[1];
      const byLetter = batchKeys.filter((key) => key.split(' ').slice(1).includes(letter));
      const mentionedPrefixes = pickLabels(text, [...new Set(batchKeys.map((key) => key.split(' ')[0]))]);
      const exactDepartment = byLetter.filter((key) => mentionedPrefixes.includes(key.split(' ')[0]));
      if (exactDepartment.length) matchedBatches.push(...exactDepartment);
      else if (byLetter.length && !mentionedPrefixes.length) matchedBatches.push(...byLetter);
      else unmatched = true;
    }
  }
  if (!matchedBatches.length && !unmatched) {
    for (const prefix of new Set(batchKeys.map((key) => key.split(' ')[0]).filter((key) => key.length >= 2))) {
      const mentionsUnknown = new RegExp('(?<!\\S)' + regex(prefix) + ' (?:section |batch )?[a-z](?!\\S)').test(text);
      if (mentionsUnknown) { unmatched = true; break; }
    }
  }
  return {
    batches: [...new Set(matchedBatches)], programs: pickLabels(text, programKeys),
    semesters: requestedSemesters(text), unmatched,
  };
}

function loadIndex(db, points) {
  db.exec(`
    CREATE TABLE feedback_points (
      point_id INTEGER PRIMARY KEY,
      department TEXT, trainer TEXT, trainer_key TEXT, batch TEXT, batch_key TEXT,
      semester INTEGER, program TEXT, program_key TEXT, category TEXT, recorded_on TEXT
    );
    CREATE INDEX by_section ON feedback_points(batch_key, semester);
    CREATE INDEX by_trainer ON feedback_points(trainer_key);
    CREATE INDEX by_program ON feedback_points(program_key);
  `);
  const add = db.prepare('INSERT INTO feedback_points VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  db.exec('BEGIN');
  for (const [i, point] of points.entries()) {
    add.run(i, point.department ?? null, point.trainer ?? null, feedbackKey(point.trainer),
      point.batch ?? null, feedbackKey(point.batch), semesterNumber(String(point.semester ?? '')),
      point.program ?? null, feedbackKey(point.program), point.category, point.date ?? null);
  }
  db.exec('COMMIT');
}

function selectRows(db, scope) {
  const clauses = [];
  const values = [];
  for (const [field, members] of [['batch_key', scope.batches], ['trainer_key', scope.trainers], ['program_key', scope.programs], ['semester', scope.semesters]]) {
    if (!members.length) continue;
    clauses.push(field + ' IN (' + members.map(() => '?').join(', ') + ')');
    values.push(...members);
  }
  if (scope.unmatched) clauses.push('0 = 1');
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  const rowIds = db.prepare('SELECT point_id FROM feedback_points ' + where + ' ORDER BY point_id').all(...values);
  const groups = db.prepare(`
    SELECT department, MIN(trainer) AS trainer, MIN(batch) AS batch, semester,
      COUNT(*) AS total, MAX(recorded_on) AS latest,
      GROUP_CONCAT(DISTINCT NULLIF(program, '')) AS programs,
      ${fields.map((field) => `SUM(CASE WHEN category = '${field}' THEN 1 ELSE 0 END) AS ${field}`).join(', ')}
    FROM feedback_points ${where}
    GROUP BY department, trainer_key, batch_key, semester
    ORDER BY department DESC, trainer, batch, semester
  `).all(...values).map((row) => ({ ...row }));
  return { rowIds, groups };
}

export function queryFeedback(points, { question = '', reference = '', trainers = [] } = {}) {
  const db = new DatabaseSync(':memory:');
  try {
    loadIndex(db, points);
    const catalog = db.prepare('SELECT DISTINCT batch, program FROM feedback_points').all();
    const terms = scopeTerms(question, catalog);
    if (reference && !terms.batches.length && !terms.programs.length && !terms.unmatched) {
      const previous = scopeTerms(reference, catalog);
      terms.batches = previous.batches;
      terms.programs = previous.programs;
      if (!terms.semesters.length) terms.semesters = previous.semesters;
    }
    const { rowIds, groups } = selectRows(db, { ...terms, trainers: trainers.map(feedbackKey) });
    return { ...terms, groups, points: rowIds.map(({ point_id }) => points[point_id]) };
  } finally {
    db.close();
  }
}

const metricChoices = [
  [/\b(?:positive|praise|appreciation)\b/, 'good', 'positive points'],
  [/\b(?:infrastructure|facilities|campus)\b/, 'campus', 'infrastructure points'],
  [/\bmixed\b/, 'mixed', 'mixed points'],
  [/\b(?:improvement only|negative only)\b/, 'bad', 'improvement-only points'],
  [/\b(?:improv\w*|negative|training concerns?|complaints?)\b/, 'concerns', 'training concerns'],
  [/\b(?:neutral|observation)\b/, 'neutral', 'observations'],
];
const trainingMetric = (row, key) => key === 'concerns' ? row.bad + row.mixed : row[key];
const exactTopics = [
  [/\b(?:paces?|syllabus|speed)\b/, 'pace', 'pace and syllabus'],
  [/\b(?:notes|materials|handouts)\b/, 'notes', 'notes and materials'],
  [/\b(?:language|kannada|english|hindi)\b/, 'language', 'language of instruction'],
  [/\b(?:practice|examples|exercises|practical)\b/, 'practice', 'practice and examples'],
  [/\b(?:clarity|explanations?)\b/, 'teaching', 'teaching and clarity'],
  [/\b(?:fans?|cooling)\b/, 'fans', 'fans and cooling'],
  [/\b(?:pcs?|computers?|monitors?)\b/, 'computers', 'PCs and monitors'],
  [/\b(?:wi fi|wifi|internet)\b/, 'facilities', 'other facilities and Wi-Fi'],
];

function quantity(count, label) {
  const singular = count === 1 ? label.replace(/\b(points|concerns|responses|observations)\b/, (word) => word.slice(0, -1)) : label;
  return `${count} ${singular}`;
}

function matchingPoints(points, metric, topics) {
  const keys = new Set(topics.map(([, key]) => key));
  return points.filter((point) => {
    const tags = (point.tags ?? []).filter((tag) => keys.has(tag.slice(0, -1)));
    if (keys.size && !tags.length) return false;
    if (metric === 'total') return true;
    if (metric === 'concerns') {
      return keys.size ? tags.some((tag) => tag.endsWith('-')) : ['bad', 'mixed'].includes(point.category);
    }
    if (point.category !== metric) return false;
    return !keys.size || !['good', 'bad', 'campus'].includes(metric)
      || tags.some((tag) => tag.endsWith(metric === 'good' ? '+' : '-'));
  });
}

function responseCount(points) {
  return new Set(points.map((point, index) => point.responseId == null ? index : point.department + '|' + point.responseId)).size;
}

function groupRows(rows, breaker, sumKey) {
  const grouped = new Map();
  for (const row of rows) {
    const details = breaker(row);
    const item = grouped.get(details.key) ?? { ...details, count: 0, total: 0 };
    item.count += trainingMetric(row, sumKey);
    item.total += row.total;
    grouped.set(details.key, item);
  }
  return [...grouped.values()];
}

function linkScope({ department, trainer, batch, semester }) {
  return { department, trainer: trainer ?? '', batch: batch ?? '', semester };
}

function sectionLabel(batch, semester) {
  return [batch || 'Section unspecified', semester ? 'Sem ' + semester : ''].filter(Boolean).join(' · ');
}

function directoryTable(groups) {
  return {
    title: 'Trainer and section records',
    columns: ['Department', 'Section', 'Trainer', 'Feedback points', 'Latest feedback'],
    rows: groups.slice(0, 200).map((row) => ({
      cells: [deptLabel[row.department], sectionLabel(row.batch, row.semester), row.trainer || 'Trainer unspecified', row.total, row.latest || 'Date unspecified'],
      link: linkScope(row),
    })),
  };
}

export function verifiedFeedbackAnswer(question, query, reference = '') {
  const text = feedbackKey(question);
  const analytics = /\b(?:positive|mixed|improv\w*|concerns?|negative|observations?|issues?|rank|most|least|best|worst|compare|how many|count|number|pace|language|infrastructure|facilities|notes|practice|trend|rate|percent\w*)\b/.test(text)
    || /\b(?:what (?:did|is|was)|show|summarize|review).*\bfeedback\b/.test(text);
  const directoryPrompt = /\b(?:directory|roster|assignments?|assign\w*|handles?|handled|teaches|taught|who.*(?:train|teach|handl)|(?:trainer|faculty) (?:of|for)|(?:which|what|list|show).*(?:sections?|batches?|trainers?))\b/;
  const wantsDirectory = directoryPrompt.test(text) || (reference && directoryPrompt.test(feedbackKey(reference)))
    || (query.batches.length && /\b(?:trainer|teacher|faculty)\b/.test(text));
  if (query.unmatched || (!query.points.length && (query.batches.length || query.semesters.length || query.programs.length))) {
    return { answer: 'No published feedback matches that section, course, or semester in the selected scope.', steps: [] };
  }
  const ranking = /\b(?:most|fewest|least|highest|lowest|rank|top)\b/.test(text);
  const dimension = /\b(?:which|what|rank|top|per|by|each) (?:section|batch)/.test(text) ? 'section'
    : /\b(?:which|what|rank|top|per|by|each) (?:trainer|faculty)/.test(text) ? 'trainer' : null;
  const measure = metricChoices.find(([pattern]) => pattern.test(text));
  const topics = exactTopics.filter(([pattern]) => pattern.test(text));
  const key = measure?.[1] ?? (topics.length && /\b(?:issues?|concerns?|problems?)\b/.test(text) ? 'concerns' : 'total');
  const byResponse = /\b(?:responses?|original comments?)\b/.test(text) && !/\bpoints?\b/.test(text);
  const label = byResponse ? (key === 'total' ? 'original responses' : 'original responses with matching feedback')
    : measure?.[2] ?? (key === 'concerns' ? 'concern points' : 'feedback points');
  const topicSuffix = topics.length ? ' about ' + topics.map(([, , name]) => name).join(' or ') : '';
  const numericRequest = /\b(?:how many|count|number of)\b/.test(text);
  if (query.groups.length && dimension && (ranking || numericRequest) && !/\b(?:rate|percent\w*)\b/.test(text)) {
    const isSection = dimension === 'section';
    const groupKey = (row) => JSON.stringify(isSection
      ? [row.department, feedbackKey(row.batch), semesterNumber(String(row.semester ?? ''))]
      : [row.department, feedbackKey(row.trainer)]);
    const groups = groupRows(query.groups, (row) => ({
      key: groupKey(row),
      label: isSection ? sectionLabel(row.batch, row.semester) : row.trainer,
      link: linkScope({ ...row, trainer: isSection ? '' : row.trainer, batch: isSection ? row.batch : '', semester: isSection ? row.semester : null }),
    }), key);
    if (topics.length || byResponse) {
      const selected = new Map();
      for (const point of matchingPoints(query.points, key, topics)) {
        const id = groupKey(point);
        if (!selected.has(id)) selected.set(id, []);
        selected.get(id).push(point);
      }
      for (const group of groups) {
        const points = selected.get(group.key) ?? [];
        group.count = byResponse ? responseCount(points) : points.length;
      }
    }
    const low = /\b(?:least|fewest|lowest)\b/.test(text);
    groups.sort((a, b) => (low ? a.count - b.count : b.count - a.count) || a.label.localeCompare(b.label));
    const top = groups.filter(({ count }) => count === groups[0].count);
    return {
      answer: ranking && top[0].count > 0 ? `${top.slice(0, 6).map(({ label: name, link }) => name + ' (' + deptLabel[link.department] + ')').join(', ')}${top.length > 6 ? ' and other groups in the table' : ''} recorded ${quantity(top[0].count, label)}${topicSuffix}${top.length > 1 ? ' each' : ''}.`
        : `Here are the recorded ${label}${topicSuffix} by ${dimension}.`,
      steps: [],
      table: { title: `Recorded ${label}${topicSuffix} by ${dimension}`, columns: ['Department', isSection ? 'Section' : 'Trainer', byResponse ? 'Matching responses' : 'Matching points', 'Total points'],
        rows: groups.slice(0, 200).map(({ label: name, count, total, link }) => ({ cells: [deptLabel[link.department], name, count, total], link })) },
    };
  }
  if (wantsDirectory && !analytics) {
    if (!query.groups.length) return { answer: 'No trainer and section records match this selection.', steps: [] };
    const count = query.groups.length;
    const named = count <= 6 ? query.groups.map((row) => `${sectionLabel(row.batch, row.semester)}: ${row.trainer}`).join('\n') : '';
    const current = /\b(?:current(?:ly)?|now|today|this term)\b/.test(text);
    return {
      answer: `Published feedback records show ${count} trainer and section ${count === 1 ? 'pairing' : 'pairings'} in this selection.${named ? '\n' + named : ''}${current ? '\nUse the teaching timetable to confirm current assignments.' : ''}${count > 200 ? '\nNarrow the selection to see any remaining rows.' : ''}`,
      steps: [],
      table: directoryTable(query.groups),
    };
  }
  if (numericRequest && !/\b(?:rate|percent\w*)\b/.test(text)
    && (measure || topics.length || /\b(?:feedback points?|responses?|feedback|original comments?)\b/.test(text))) {
    const points = matchingPoints(query.points, key, topics);
    const count = byResponse ? responseCount(points) : points.length;
    return { answer: `This selection has ${quantity(count, label)}${topicSuffix}.`, steps: [] };
  }
  return null;
}
