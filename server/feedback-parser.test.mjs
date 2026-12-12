import assert from "node:assert/strict";
import test from "node:test";
import { classifyFeedback, MAX_POINTS, MAX_RECORDS, parseFeedback } from "./feedback-parser.mjs";

const defaults = {
  department: "Core",
  trainer: "Default trainer",
  batch: "ECE Q",
  semester: 5,
  source: "Pasted text",
};

test("reads scanned form headings and preserves number, text, page and point offsets", () => {
  const result = parseFeedback([
    {
      page: 7,
      text: [
        "DATE: 21/11/30 | EXPERT NAME: Sample Trainer",
        "DEPARTMENT & SECTION: ECE Q 5th Sem | PROGRAM: Design Basics",
        "YOUR FEEDBACKS PLEASE",
        "SL. NO. | FEEDBACK",
        "1. The trainer explains clearly, but the computers are",
        "not working. Please fix them.",
        "2) Please share notes.",
      ].join("\n"),
    },
  ], defaults);

  assert.deepEqual(result.warnings, []);
  assert.equal(result.records.length, 2);
  const [first, second] = result.records;
  assert.deepEqual({
    page: first.page, entry: first.entry, trainer: first.trainer, batch: first.batch, date: first.date,
    semester: first.semester, program: first.program, source: first.source, department: first.department,
  }, {
    page: 7, entry: 1, trainer: "Sample Trainer", batch: "ECE Q", date: "2030-11-21",
    semester: 5, program: "Design Basics", source: "Pasted text", department: "Core",
  });
  const [cut] = result.pointCuts[first.id];
  assert.equal(first.comment.slice(0, cut).trim(), "The trainer explains clearly,");
  assert.equal(first.comment.slice(cut), "but the computers are not working. Please fix them.");
  assert.deepEqual(result.pointTopics[first.id], [["teaching+"], ["computers-"]]);
  assert.deepEqual(result.tags[second.id], ["notes-"]);
});

test("handles page markers and page metadata without inventing missing details", () => {
  const pasted = parseFeedback("Page 1\n3. Well explained.\fPage 4\n2. We need more examples.");
  assert.deepEqual(pasted.records.map(({page,entry,date,trainer,batch}) => [page,entry,date,trainer,batch]), [
    [1,3,null,null,null], [4,2,null,null,null],
  ]);
  assert.equal(pasted.warnings.length, 2);

  const page = {
    text: "Trainer: Page trainer\nDepartment: ECE | Section: L\nDate: 32/11/2026\n1. Useful.",
    metadata: { trainer: "Reviewed trainer", semester: "3rd sem" },
  };
  const edited = parseFeedback([page], defaults);
  assert.equal(edited.records[0].trainer, "Reviewed trainer");
  assert.equal(edited.records[0].batch, "ECE L");
  assert.equal(edited.records[0].semester, 3);
  assert.equal(edited.records[0].date, null);
  assert(edited.warnings.some(message => message.includes("invalid date")));
});

test("keeps repeated entries distinct and ignores explicitly labeled student metadata", () => {
  const pasted = [
    "Student name: Test Student",
    "Registration number: 1AB26CS123",
    "1. Good teaching",
    "1. Good teaching",
    "2. Notes were sent to test.student@example.test.",
  ].join("\n");
  const result = parseFeedback(pasted, defaults);
  assert.equal(result.records.length, 3);
  assert.equal(result.records[0].trainer, defaults.trainer);
  assert.equal(result.records[0].comment, result.records[1].comment);
  assert.notEqual(result.records[0].id, result.records[1].id);
  assert.equal(result.records[0].id, parseFeedback(pasted, defaults).records[0].id);
  assert(result.warnings.some(message => message.includes("repeated entry")));
  assert(result.warnings.some(message => message.includes("student-identifying")));
  assert(!result.warnings.join(" ").includes("example.test"));
});

test("classifies explicit praise and concerns while leaving factual statements neutral", () => {
  const samples = [
    ["Good teaching.", "good", ["teaching+"]],
    ["The Internet is slow.", "campus", ["facilities-"]],
    ["Bad computer lab equipment.", "campus", ["computers-"]],
    ["The teacher's explanation is good but she speaks too fast.", "mixed", ["teaching+", "pace-"]],
    ["Please provide notes.", "bad", ["notes-"]],
    ["I do not have any issues.", "good", ["general+"]],
    ["The classes run weekly.", "neutral", ["general?"]],
    ["We would like more assignments.", "bad", ["practice-"]],
  ];
  for (const [text, category, tags] of samples) {
    const actual = classifyFeedback(text);
    assert.equal(actual.category, category, text);
    assert.deepEqual(actual.tags, tags, text);
    assert(actual.evidence.every((item) => text.includes(item.text)), text);
  }
});

test("enforces import limits without truncating source content", () => {
  const tooManyRecords = Array.from({ length: MAX_RECORDS + 1 }, (_, i) => (i + 1) + ". Good teaching.").join("\n");
  assert.throws(() => parseFeedback(tooManyRecords, defaults), new RegExp("at most " + MAX_RECORDS + " feedback records"));

  const tooManyPoints = "1. " + "The speaker explained the topic. ".repeat(MAX_POINTS + 1);
  assert.throws(() => parseFeedback(tooManyPoints, defaults), new RegExp("at most " + MAX_POINTS + " feedback points"));
});
