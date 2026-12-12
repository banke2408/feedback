import { createHash } from "node:crypto";

export const MAX_RECORDS = 250;
export const MAX_POINTS = 500;

const infrastructureTopics = new Set(["fans", "computers", "facilities"]);
const topicPatterns = [
  ["teaching", /\b(?:teach(?:es|ing)?|explain\w*|explanations?|training|concepts?|clarif\w*|clarity|understand\w*|understood|(?:class|lessons?|topics?) (?:is|are|was|were) clear|clear(?:s|ed)? (?:our |my |all )?doubts?|audib\w*|voice|speak louder|hear (?:the|him|her|from)|information (?:about|on|of) (?:the )?(?:apps?|systems?|topics?))\b/i],
  ["pace", /\b(?:pace|pac(?:ed|ing)|(?:too |very )?fast(?:er)?|slow(?:er|ly)?|speed|rushing|rush(?:es|ed)?|syllabus|lagging|behind (?:the |on the )?schedule|punctual\w*|more time|less time|repeat(?:s|ed|ing)?|cover(?:s|ed|ing)? (?:more|fewer|less)|late (?:to|for) class)\b/i],
  ["practice", /\b(?:practi[cs]\w*|hands[ -]on|examples?|projects?|exercises?|assignments?|demos?|demonstrat\w*|worked problems?|activities|real[ -]life|real[ -]world|lab work|programming exercises?)\b/i],
  ["support", /\b(?:friendly|support(?:ive)?|approach(?:able|es|ed)?|interactive|interaction|engage\w*|cooperat\w*|mentor\w*|patient\w*|individually|personal attention|one[ -](?:to[ -]|on[ -])one|attention to|(?:each|every) student|participat\w*|encourag\w*|helpful guidance|respectful|polite|rude)\b/i],
  ["notes", /\b(?:notes|handouts?|slides|textbooks?|reference(?:s| materials?)?|(?:study|course|learning) materials?|print(?:ed|out) materials?)\b/i],
  ["language", /\b(?:Kannada|Hindi|English|Tamil|Telugu|Marathi|Urdu|Malayalam|translate|translation|language (?:of instruction|barrier|problem)|bilingual)\b/i],
  ["fans", /\b(?:fans?|A\/?C|air[ -]condition\w*|ventilation|cooling|air flow|(?:classroom|room|lab) (?:is |was )?(?:too )?(?:hot|warm|stuffy)|too (?:hot|warm|stuffy))\b/i],
  ["computers", /\b(?:computers?|PCs?|laptops?|desktops?|monitors?|keyboards?|mice|mouses?|(?:computer|lab|desktop) systems?|startup menu|reboot|boot up|software access|login (?:issue|problem)|(?:app|software) (?:is |was )?(?:not opening|not working|unavailable)|(?:screen|screens) of (?:the )?PCs?)\b/i],
  ["facilities", /\b(?:Wi[ -]?Fi|(?:internet|network)(?: connection)?|projector|screen (?:is |was )?(?:not |barely )?visible|electricity|power (?:cut|outage)|tables?|chairs?|seat(?:ing|s)|clean(?:ness|liness)?|dirty|facilit(?:y|ies)|outlets?|(?:lab|room|classroom) maintenance)\b/i],
  ["schedule", /\b(?:schedules?|timetable|reschedul\w*|substitut\w*|cancell?\w*|(?:teacher|trainer) absent|(?:teacher|trainer) (?:is |was )?on leave|leave for \d|class cover|missed classes|attendance|exam arrangements?|make[ -]?up classes?)\b/i],
];

const concernPatterns = [
  /\b(?:should|must|need(?:s|ed)? to|please|i wish|we wish|it would be (?:better|helpful|good)|better if|could be (?:better|improved|clearer)|(?:would|could) (?:you|the teacher|the trainer))\b/i,
  /\b(?:need(?:s|ed)?|want(?:s|ed)?|would like|expect(?:s|ing)?|request(?:s|ed)?|prefer(?:s|red)?) (?:(?:some|a|an|good|better|working|performing|performer) ){0,4}(?:more|less|longer|shorter|better|clearer|different|additional|computers?|systems?|notes|examples|practice|repair\w*|improv\w*|explanations?|help|attention)\b/i,
  /\b(?:more|additional|extra|better|clearer) (?:practi[cs]\w*|notes|examples?|details?|materials?|hands[ -]on|working (?:PCs?|computers?|monitors?))\b/i,
  /\b(?:repair|replace|fix|improv(?:e|ement)|upgrade|provide|share|give|include|add|slow down|speed up|clean)\b(?= (?:the|these|our|some|us|more|better|additional|a|an|notes|working|practi[cs]\w*)\b)|^(?:repair|fix|upgrade|slow down|speed up|improve|provide|share|give)\b/i,
  /\b(?:not|never|cannot|can't|couldn't|didn't|doesn't|don't|isn't|aren't|wasn't|weren't|won't|unable to)(?!\s+(?:only|just|bad|an? (?:issue|problem)))\b(?:[\s-]+[\p{L}]+){0,3}/iu,
  /\b(?:no|without|lack(?:s|ing|ed)?|missing) (?:(?:any|a|proper|enough|working|much|the) )?(?:clear\w*|notes|examples?|practice|help|attention|(?:working )?(?:computers?|monitors?)|Wi[ -]?Fi|internet|network|access|time|sound|information|explanations?)\b/i,
  /\b(?:but|however)\s+(?:(?:the |our )?(?:teacher|trainer|class) |(?:she|he|they) )?(?:(?:is |was |goes |going |speaks |teaches |teaching |explaining )?fast)\b/i,
  /\b(?:problem\w*|issues?|concerns?|barrier|faulty|broken|intermittent|unstable|confus\w*|bad|poor|unclear|ineffective|unhelpful|dissatisf\w*|dirty|rude|uncomfortable|inaudible|slow(?:er|ly)?|difficult to (?:hear|follow|understand)|too (?:fast|quick\w*|slow\w*|hot|warm|stuffy|much time)|rush\w*|lagging|behind (?:on )?(?:the )?(?:syllabus|schedule|other sections)|outage\w*|late (?:to|for) class|shortage|insufficient|wast(?:e|es|ed|ing) time|stuck|freez\w*|crash\w*|did not meet)\b/i,
].map((pattern) => new RegExp(pattern.source, pattern.flags + "g"));

const praisePattern = /\b(?:good|great|excellent|outstanding|amazing|best|fantastic|wonderful|clear(?:ly)?|easy|easier|well|effective|useful|helpful|help(?:ed|s)? (?:me|us|learn|understand)|liked?|loved?|appreciat\w*|enjoy\w*|satisfi\w*|nice(?:ly)?|friendly|supportive|approachable|patient\w*|interactive|polite|informative|interesting|punctual|on time|beneficial|valuable|understood|learn(?:ed|t) (?:a lot|many|new|how)|improv(?:ed|es) (?:my|our)|well[ -]organized|work(?:ed|ing|s)? fine|work(?:ed|ing|s)? properly|thank(?:s| you))\b/i;
const reassurancePattern = /\b(?:no(?:\s+(?:major|real|significant|technical|practical))?\s+(?:problem\w*|issues?|complaints?|concerns?)|(?:do not|did not|don't|didn't) (?:have|face|notice) (?:any )?(?:problem\w*|issues?|complaints?|concerns?)|not\s+(?:bad|an? (?:issue|problem))|(?:nothing|none) to improve)\b/ig;
const trailingElaboration = /^(?:for example|for instance|such as|that(?:'|’)s why|as a result|please (?:fix|repair|replace) (?:it|them)\b|thank(?:s| you)\b|i appreciate (?:it|that)\b)/i;
const wordLike = /[\p{L}\p{N}]/u;
const sentenceSegmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter("en", { granularity: "sentence" })
  : null;

function atomicAnalysis(value) {
  const text = value.trim();
  const normalized = text.replace(/[‘’]/g, "'");
  let remaining = normalized;
  const reassurances = [...remaining.matchAll(reassurancePattern)];
  remaining = remaining.replace(reassurancePattern, (match) => " ".repeat(match.length));
  const concerns = [];
  for (const pattern of concernPatterns) {
    const matches = [...remaining.matchAll(pattern)];
    concerns.push(...matches.map(({ 0: phrase, index }) => ({ phrase, index })));
    remaining = remaining.replace(pattern, (match) => " ".repeat(match.length));
  }
  const praise = remaining.match(praisePattern);
  const topics = topicPatterns.filter(([, pattern]) => pattern.test(normalized)).map(([topic]) => topic);
  if (!topics.includes("computers") && /\bsystems?\b/i.test(normalized) && /\b(?:not (?:work\w*|support\w*|open\w*|start\w*)|boot|crash\w*|working|repair\w*|upgrad\w*|perform\w*)\b/i.test(normalized)) topics.push("computers");
  if (/\b(?:internet|wi[ -]?fi|network)\b/i.test(normalized) && !/\b(?:teach\w*|class|pace|syllabus|topic)\b/i.test(normalized)) {
    const pace = topics.indexOf("pace");
    if (pace !== -1) topics.splice(pace, 1);
  }
  const positive = [...reassurances, ...(praise ? [praise] : [])]
    .map((match) => text.slice(match.index, match.index + match[0].length));
  const negative = concerns.map(({ phrase, index }) => text.slice(index, index + phrase.length));
  if (topics.includes("teaching") && topics.length > 1 && negative.length && !positive.length && !/\b(?:concept|clarity|clarif|explain|explanat|understa|audib|voice|hear|question|doubt)\w*/i.test(normalized)) {
    topics.splice(topics.indexOf("teaching"), 1);
  }
  if (!topics.length) topics.push("general");
  if (/^(?:n\/?a|none|nil|nothing)[.!]?$/i.test(normalized)) return [{ tag: "general?", text }];
  const evidence = [];
  for (const topic of topics) {
    if (positive.length) evidence.push({ tag: topic + "+", text: positive[0] });
    if (negative.length) evidence.push({ tag: topic + "-", text: negative[0] });
    if (!positive.length && !negative.length) evidence.push({ tag: topic + "?", text });
  }
  return evidence;
}

function feedbackCategory(tags) {
  if (tags.some((tag) => tag.endsWith("-") && infrastructureTopics.has(tag.slice(0, -1)))) return "campus";
  const positive = tags.some((tag) => tag.endsWith("+"));
  const concern = tags.some((tag) => tag.endsWith("-"));
  if (positive && concern) return "mixed";
  if (positive) return "good";
  if (concern) return "bad";
  return "neutral";
}

export function classifyFeedback(text) {
  if (typeof text !== "string") throw new TypeError("Feedback must be text.");
  const cuts = splitPoints(text);
  const evidence = new Map();
  const boundaries = [0, ...cuts, text.length];
  for (let i = 1; i < boundaries.length; i++) {
    for (const match of atomicAnalysis(text.slice(boundaries[i - 1], boundaries[i]))) {
      if (!evidence.has(match.tag)) evidence.set(match.tag, match);
    }
  }
  const tags = [...evidence.keys()];
  return { category: feedbackCategory(tags), tags, evidence: [...evidence.values()] };
}

function differentTopics(left, right) {
  const topics = new Set(left.map(({ tag }) => tag.slice(0, -1)));
  return right.some(({ tag }) => !topics.has(tag.slice(0, -1)));
}

function oppositeTones(left, right) {
  const tone = (entries, suffix) => entries.some(({ tag }) => tag.endsWith(suffix));
  return (tone(left, "+") && tone(right, "-")) || (tone(left, "-") && tone(right, "+"));
}

function directlyRelatedRequest(previous, next) {
  if (!/^(?:please|we (?:need|want)|(?:the |my |our )?\w+ (?:should|needs? to))\b/i.test(next)) return false;
  const earlierConcerns = atomicAnalysis(previous).map(({ tag }) => tag).filter((tag) => tag.endsWith("-"));
  const laterConcerns = atomicAnalysis(next).map(({ tag }) => tag).filter((tag) => tag.endsWith("-"));
  return laterConcerns.length > 0 && laterConcerns.every((tag) => earlierConcerns.includes(tag));
}

// Boundaries use indices into the original comment so the dashboard can show its exact slices.
function splitPoints(comment) {
  const sentences = sentenceSegmenter
    ? [...sentenceSegmenter.segment(comment)].map(({ index }) => index)
    : [0, ...Array.from(comment.matchAll(/[.!?](?:\s+|$)(?=\S)/g), match => match.index + match[0].length)];
  const candidates = [];
  for (let i = 0; i < sentences.length; i++) {
    const start = sentences[i];
    const end = sentences[i + 1] ?? comment.length;
    const segment = comment.slice(start, end);
    if (i && !trailingElaboration.test(segment.trim()) && !directlyRelatedRequest(comment.slice(sentences[i - 1], start), segment.trim())) candidates.push(start);
    let clauseStart = 0;
    for (const boundary of segment.matchAll(/[,;]?\s+\b(but|however|yet|although|except|and|while|also)\b|[,;]\s+(?=(?:please|we (?:need|want)|should|needs?|not enough)\b)/ig)) {
      const connective = (boundary[1] ?? "").toLowerCase();
      if (connective === "but" && /^but\s+also\b/i.test(segment.slice(boundary.index).trim()) && /\bnot\s+only\b/i.test(segment.slice(0, boundary.index))) continue;
      const pointStart = boundary[1] ? boundary.index + boundary[0].lastIndexOf(boundary[1]) : boundary.index + boundary[0].length;
      const before = segment.slice(clauseStart, boundary.index).trim();
      const after = segment.slice(pointStart).replace(/^(?:but|however|yet|although|except|and|while|also)\b[\s,]*/i, "").trim();
      if (!wordLike.test(before) || !wordLike.test(after)) continue;
      const left = atomicAnalysis(before);
      const right = atomicAnalysis(segment.slice(pointStart));
      const enough = after.split(/\s+/).length >= 2;
      if (!enough || !oppositeTones(left, right) && !(differentTopics(left, right) && connective !== "and" && connective !== "also")) continue;
      candidates.push(start + pointStart);
      clauseStart = pointStart;
    }
    if (candidates.length > MAX_POINTS) break;
  }
  return [...new Set(candidates)].sort((a, b) => a - b).filter((index) =>
    index > 0 && wordLike.test(comment.slice(index))
  );
}

const heading = /\b(department\s*(?:&|and)\s*section|dept\.?\s*,\s*sem\.?\s*(?:&|and)\s*sec\.?|expert\s*name|(?:name\s*of\s*(?:the\s*)?)?trainer(?:\s*name)?|instructor(?:\s*name)?|department|dept\.?|batch(?:\s*name)?|section|semester|sem\.?|date|(?:name\s*of\s*(?:the\s*)?)?program(?:me)?(?:\s*name)?|course(?:\s*name)?)\s*[:：]\s*/ig;
const sectionSemester = /\b(1st|2nd|3rd|\d{1,2}(?:th|st|nd|rd)?|[IVX]+)\s*(?:semester|sem\.?)\b/i;
const explicitRow = /^\s*(?:\|\s*)?(?:(?:#?\s*(\d{1,3})\s*[.)\]:>|-](?!\d)\s*)|([•●▪‣*+–—-])\s+)(.*)$/u;
const columnRow = /^(\d{1,3})(?:\t+| {2,})(\p{L}.*)$/u;
const standaloneNumber = /^\s*#?(\d{1,3})[.)\]:>|-]?\s*$/;
const pageLine = /^\s*\[?\s*(?:-{2,}\s*)?(?:page|página)\s+(\d{1,3})(?:\s+(?:of|\/)\s+\d{1,3})?\s*(?:-{2,}\s*)?\]?\s*$/i;
const formLabel = /^(?:your feedbacks? please|feedbacks?(?: form| comments?)?|comments?|suggestions?|responses?|serial\s*(?:number|no\.?)|s\.?\s*l\.?\s*n(?:o|um)\.?\s*(?:[|:]\s*(?:feedback|comments?)?)?|student(?:\s+(?:name|signature|id|roll(?:\s+no\.?)?))?\s*[:：].*|(?:name|email|phone|mobile|USN|roll\s*(?:number|no\.?)|registration\s*(?:number|no\.?)|signature)\s*[:：].*|scanned with camscanner|your prompt feedback will help us to improvise every time)\s*:?$/i;
const formBrand = /^(?:poojya dod(d)?appa appa(?: college of engineering)?|pda college of engineering|medini technologies|corporate at campus|preparing for the future|centre of excellence)\.?$/i;
const concernStarts = /^(?:very good|excellent|good\b|bad\b|nice\b|average\b|clear (?:examples?|explanations?)\b|needs?\b|please\b|no (?:issues?|problems?|complaints?|comments?)\b|(?:i|we) (?:would|need|want|like|enjoy|understand|learn|think|found|am|are)\b|(?:the )?(?:trainer|teacher|class|teaching|course|session|computers?|office|lab|mam|ma(?:'|’)am|sir|she|he|they)\b)/i;
const labeledIdentity = /\b(?:student (?:name|id)|my name is|signature|USN|roll\s*(?:number|no\.?)|reg(?:istration)?\s*(?:number|no\.?))\s*[:#-]?\s*\S|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b(?:\+?91[\s.-]?)?[6-9](?:[\s.-]?\d){9}\b|\b[1-9][A-Z]{2}\d{2}[A-Z]{2}\d{3}\b/i;
const metadataKeys = ["department", "trainer", "batch", "section", "semester", "date", "program", "source"];
const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function cleanField(value) {
  return typeof value === "string" ? value.trim().replace(/^[\s|]+|[\s|]+$/g, "") || null : null;
}

function parseSemester(value) {
  if (typeof value === "number") return Number.isInteger(value) && value > 0 && value <= 12 ? value : null;
  const match = cleanField(value)?.match(/^(\d{1,2})(?:st|nd|rd|th)?(?:\s*(?:sem(?:ester)?\.?))?$|^([ivx]+)(?:rd|th)?(?:\s*(?:sem(?:ester)?\.?))?$/i);
  if (!match) return null;
  const roman = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
  const number = match[1] ? Number(match[1]) : roman.indexOf(match[2].toUpperCase()) + 1;
  return number > 0 && number <= 12 ? number : null;
}

function parseDate(value) {
  const date = cleanField(value);
  if (!date) return null;
  let year, month, day;
  const iso = date.match(/^(\d{4})[-/]([01]?\d)[-/]([0-3]?\d)$/);
  const numeric = date.match(/^([0-3]?\d)\s*[-/.]\s*([01]?\d)\s*[-/.]\s*(\d{2}|\d{4})$/);
  const named = date.match(/^([0-3]?\d)(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})[\s,-]+(\d{2}|\d{4})$/i);
  if (iso) [, year, month, day] = iso;
  else if (numeric || named) {
    [, day, month, year] = numeric ?? named;
    if (named) month = monthNames.indexOf(month.slice(0, 3).toLowerCase()) + 1;
  } else return null;
  year = Number(year);
  if (year < 100) year += 2000;
  month = Number(month);
  day = Number(day);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 2100 || parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return parsed.toISOString().slice(0, 10);
}

function metadataFields(value, label, warnings) {
  const fields = {};
  if (value === undefined || value === null) return fields;
  if (typeof value !== "object" || Array.isArray(value)) throw new TypeError("Feedback metadata must be an object.");
  for (const key of metadataKeys) {
    if (value[key] === undefined || value[key] === null || value[key] === "") continue;
    const normalized = key === "semester" ? parseSemester(value[key]) : key === "date" ? parseDate(value[key]) : cleanField(value[key]);
    if (!normalized) warnings.add(label + " has an unreadable or invalid " + key + ".");
    else fields[key] = normalized;
  }
  return fields;
}

function readHeading(line) {
  const matches = [...line.matchAll(heading)];
  if (!matches.length || !/^[\s|,]*$/.test(line.slice(0, matches[0].index))) {
    const semester = line.trim().match(/^(?:semester|sem\.?)[\s]+([\w]+)$|^([\w]+)\s+(?:semester|sem\.?)$/i);
    return semester ? { semester: semester[1] ?? semester[2] } : null;
  }

  const found = {};
  for (const [i, match] of matches.entries()) {
    const field = match[1].toLowerCase().replace(/\./g, "");
    const value = line.slice(match.index + match[0].length, matches[i + 1]?.index).trim().replace(/[,|]\s*$/, "");
    if (!value) continue;
    if (field.startsWith("department") || field.startsWith("dept")) {
      if (field.includes("section") || field.includes("sec")) {
        const sem = value.match(sectionSemester);
        if (sem) found.semester ??= sem[1];
        found.batch = value.replace(sectionSemester, "").replace(/^[,\s|]+|[,\s|]+$/g, "");
      } else if (/^(?:IT|CORE)(?: DEPARTMENT)?$/i.test(value)) found.department = value.replace(/\s+department$/i, "");
      else found.academic = value;
    } else if (field.startsWith("batch")) found.batch = value;
    else if (field === "section") found.section = value;
    else if (field.startsWith("sem")) found.semester = value;
    else if (field === "date") found.date = value;
    else if (/(?:program|course)/.test(field)) found.program = value;
    else found.trainer = value;
  }
  return found;
}

function splitPageText(text) {
  const pages = [];
  let pending = [];
  let number = 1;
  const flush = () => {
    if (pending.some(line => line.trim())) pages.push({ page: number, text: pending.join("\n") });
    pending = [];
  };
  for (const piece of text.split("\f")) {
    for (const line of piece.split(/\r\n|\n|\r/)) {
      const marker = line.match(pageLine);
      if (marker) {
        flush();
        number = Number(marker[1]);
      } else pending.push(line);
    }
    flush();
    number++;
  }
  return pages;
}

function attachSection(batch, section) {
  if (!section) return batch ?? null;
  if (!batch) return section;
  if (batch.toLowerCase() === section.toLowerCase() || batch.toLowerCase().endsWith(" " + section.toLowerCase())) return batch;
  return batch + " " + section;
}

function joinEntry(lines) {
  return lines.map(line => line.trim()).filter(Boolean).join(" ");
}

function parsePage(page, index, defaults, warnings) {
  if (!page || typeof page !== "object" || typeof page.text !== "string") throw new TypeError("Each page must include its text.");
  const number = page.page ?? index + 1;
  if (!Number.isSafeInteger(number) || number < 1) throw new RangeError("Page numbers must be positive integers.");
  const label = "Page " + number;
  const perPage = metadataFields(page.metadata, label, warnings);
  const headings = {};
  const usedEntries = new Set();
  const records = [];
  let numbered = false;
  let current = null;
  let blank = false;
  let autoEntry = 1;

  const endEntry = () => {
    if (!current || current.lines.length === 0) {
      current = null;
      return;
    }
    const comment = joinEntry(current.lines);
    if (!wordLike.test(comment)) {
      current = null;
      return;
    }
    if (records.length === MAX_RECORDS) throw new RangeError("An import supports at most " + MAX_RECORDS + " feedback records.");
    const local = metadataFields(headings, label, warnings);
    const metadata = { ...defaults, ...local, ...perPage };
    const inferredBatch = local.batch ?? cleanField(headings.academic) ?? defaults.batch;
    const section = perPage.section ?? local.section ?? defaults.section;
    const batch = attachSection(perPage.batch ?? inferredBatch, section);
    const entry = current.entry ?? autoEntry;
    autoEntry = Math.max(autoEntry, entry + 1);
    if (usedEntries.has(entry)) warnings.add(label + " has repeated entry numbers. Every comment was retained.");
    usedEntries.add(entry);
    const record = {
      department: metadata.department ?? null,
      trainer: metadata.trainer ?? null,
      batch,
      semester: metadata.semester ?? null,
      date: metadata.date ?? null,
      program: metadata.program ?? null,
      source: metadata.source ?? null,
      page: number,
      entry,
      comment,
      ...(/\[(?:illegible|unclear|unreadable|text cut off)\]/i.test(comment) ? { readability: "partial" } : {}),
    };
    if (!record.trainer || !record.batch) warnings.add(label + " is missing a trainer or batch.");
    if (labeledIdentity.test(comment)) warnings.add(label + " may include student-identifying information. Review its comments before publishing.");
    const seed = JSON.stringify([record, index, records.length]);
    record.id = "import-" + createHash("sha256").update(seed).digest("hex").slice(0, 24);
    records.push(record);
    current = null;
  };

  for (const raw of page.text.split(/\r\n|\n|\r/)) {
    const line = raw.trim();
    if (!line) {
      blank = true;
      continue;
    }
    const parsed = readHeading(line);
    if (parsed) {
      endEntry();
      Object.assign(headings, parsed);
      numbered = false;
      blank = false;
      continue;
    }
    if (formLabel.test(line) || !current && !records.length && formBrand.test(line)) continue;
    const row = line.match(explicitRow);
    const column = line.match(columnRow);
    const lone = line.match(standaloneNumber);
    if (row || column || lone) {
      endEntry();
      numbered = true;
      const entry = Number(row?.[1] ?? column?.[1] ?? lone?.[1]);
      const value = (row?.[3] ?? column?.[2])?.trim();
      current = { entry: Number.isSafeInteger(entry) && entry > 0 ? entry : null, lines: value ? [value] : [] };
    } else {
      if (!numbered && current && (blank || concernStarts.test(line) && !/[,;:\/-]$/.test(current.lines.at(-1)))) {
        endEntry();
      }
      current ??= { entry: null, lines: [] };
      current.lines.push(line);
    }
    blank = false;
  }
  endEntry();
  if (!records.length && page.text.trim()) warnings.add(label + " contains no recognizable feedback.");
  return records;
}

export function parseFeedback(input, defaults = {}) {
  const warnings = new Set();
  const metadata = metadataFields(defaults, "Default metadata", warnings);
  const pages = typeof input === "string" ? splitPageText(input) : input;
  if (!Array.isArray(pages)) throw new TypeError("Feedback must be text or an array of text pages.");

  const records = [];
  const tags = {};
  const pointCuts = {};
  const pointTopics = {};
  let points = 0;
  for (const [index, page] of pages.entries()) {
    const parsed = parsePage(page, index, metadata, warnings);
    if (records.length + parsed.length > MAX_RECORDS) throw new RangeError("An import supports at most " + MAX_RECORDS + " feedback records.");
    for (const record of parsed) {
      const cuts = splitPoints(record.comment);
      points += cuts.length + 1;
      if (points > MAX_POINTS) throw new RangeError("An import supports at most " + MAX_POINTS + " feedback points.");
      const boundaries = [0, ...cuts, record.comment.length];
      const parts = boundaries.slice(1).map((end, i) =>
        atomicAnalysis(record.comment.slice(boundaries[i], end)).map(({ tag }) => tag)
      );
      tags[record.id] = [...new Set(parts.flat())];
      if (cuts.length) {
        pointCuts[record.id] = cuts;
        pointTopics[record.id] = parts;
      }
      records.push(record);
    }
  }
  if (!records.length) warnings.add("No feedback records were found.");
  return { records, tags, pointCuts, pointTopics, warnings: [...warnings] };
}
