import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { DocumentExtractionError, MAX_DOCUMENT_BYTES, extractDocument } from "../server/extract-document.mjs";

function zip(entries) {
  const files = [];
  const directory = [];
  let offset = 0;
  for (const [name, source] of entries) {
    const filename = Buffer.from(name);
    const bytes = Buffer.from(source);
    const checksum = crc32(bytes);
    const compressed = deflateRawSync(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(filename.length, 26);
    files.push(local, filename, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(filename.length, 28);
    central.writeUInt32LE(offset, 42);
    directory.push(central, filename);
    offset += local.length + filename.length + compressed.length;
  }
  const footer = Buffer.alloc(22);
  footer.writeUInt32LE(0x06054b50);
  footer.writeUInt16LE(entries.length, 8);
  footer.writeUInt16LE(entries.length, 10);
  footer.writeUInt32LE(directory.reduce((sum, entry) => sum + entry.length, 0), 12);
  footer.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, ...directory, footer]);
}

const WORD_TYPE = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const WORD_START = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>';
const WORD_END = "</w:body></w:document>";

function wordDoc(paragraphs, prefix = "") {
  return zip([
    ["[Content_Types].xml", WORD_TYPE],
    ["word/document.xml", prefix + WORD_START + paragraphs + WORD_END],
  ]);
}

function makePdf(pageStreams, fonts = ["<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"]) {
  const firstPageNumber = 3 + fonts.length;
  const pageNumbers = pageStreams.map((_, index) => `${firstPageNumber + 2 * index} 0 R`);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pageStreams.length} /Kids [${pageNumbers.join(" ")}] >>`,
    ...fonts,
  ];
  for (const [index, stream] of pageStreams.entries()) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${firstPageNumber + 1 + 2 * index} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    );
  }
  let output = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f "];
  for (const [index, object] of objects.entries()) {
    offsets.push(`${String(Buffer.byteLength(output)).padStart(10, "0")} 00000 n `);
    output += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(output);
  output += `xref\n0 ${offsets.length}\n${offsets.join("\n")}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(output);
}

function documentError(code, statusCode = 422) {
  return (error) => error instanceof DocumentExtractionError && error.code === code && error.statusCode === statusCode;
}

test("reads case-insensitive text and Markdown extensions and Unicode encodings", async () => {
  const utf8 = Uint8Array.from(Buffer.from("ಪ್ರತಿಕ್ರಿಯೆ café\r\nMore feedback"));
  assert.deepEqual(await extractDocument({ filename: "class.TXT", bytes: utf8 }), {
    format: "txt",
    pages: [{ page: 1, text: "ಪ್ರತಿಕ್ರಿಯೆ café\nMore feedback" }],
  });
  const utf16 = Buffer.from("\uFEFFこんにちは", "utf16le");
  assert.deepEqual(await extractDocument({ filename: "class.md", bytes: utf16 }), {
    format: "md",
    pages: [{ page: 1, text: "こんにちは" }],
  });
});

test("enforces extension, input and output size, and text encoding", async () => {
  await assert.rejects(extractDocument({ filename: "notes.csv", bytes: Buffer.from("x") }), documentError("unsupported_file_type", 415));
  await assert.rejects(extractDocument({ filename: "empty.txt", bytes: Buffer.alloc(0) }), documentError("empty_file"));
  await assert.rejects(extractDocument({ filename: "empty.txt", bytes: Buffer.from(" \n") }), documentError("document_no_text"));
  await assert.rejects(extractDocument({ filename: "fake.txt", bytes: Buffer.from("%PDF-1.4") }), documentError("file_type_mismatch", 415));
  await assert.rejects(extractDocument({ filename: "fake.pdf", bytes: Buffer.from("Not a PDF") }), documentError("invalid_pdf"));
  await assert.rejects(extractDocument({ filename: "binary.txt", bytes: Buffer.from([0x41, 0, 0x42]) }), documentError("invalid_text"));
  await assert.rejects(extractDocument({ filename: "binary.txt", bytes: Buffer.from([0xff]) }), documentError("invalid_text_encoding"));
  await assert.rejects(extractDocument({ filename: "large.txt", bytes: Buffer.alloc(MAX_DOCUMENT_BYTES + 1) }), documentError("file_too_large", 413));
  await assert.rejects(extractDocument({ filename: "long.txt", bytes: Buffer.alloc(120_001, 0x41) }), documentError("document_text_too_long", 413));
});

test("extracts ordinary Word paragraphs, runs, entities and tab characters", async () => {
  const bytes = wordDoc(
    '<w:p><w:r><w:t>Clarté &amp; </w:t></w:r><w:r><w:t>ಕನ್ನಡ</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>Practical</w:t><w:tab/><w:t>examples</w:t></w:r></w:p>',
  );
  assert.deepEqual(await extractDocument({ filename: "forms.docx", bytes }), {
    format: "docx",
    pages: [{ page: 1, text: "Clarté & ಕನ್ನಡ\nPractical\texamples" }],
  });
});

test("rejects invalid Word archives and oversized Word XML", async () => {
  const fake = zip([["notes.xml", "<notes>hello</notes>"]]);
  await assert.rejects(extractDocument({ filename: "fake.docx", bytes: fake }), documentError("invalid_docx"));
  const withDocumentType = wordDoc("<w:p/>", "<!DOCTYPE document>");
  await assert.rejects(extractDocument({ filename: "doctype.docx", bytes: withDocumentType }), documentError("invalid_docx"));
  const oversized = wordDoc(`<w:p><w:r><w:t>${"x".repeat(4 * 1024 * 1024)}</w:t></w:r></w:p>`);
  await assert.rejects(extractDocument({ filename: "big.docx", bytes: oversized }), documentError("document_text_too_long", 413));
});

test("extracts selectable PDF text and preserves page numbers including an empty page", async () => {
  const bytes = makePdf([
    "BT /F1 12 Tf 50 700 Td <436166e920666565646261636b> Tj ET",
    "",
    "BT /F1 12 Tf 50 700 Td (More discussion) Tj ET",
  ]);
  assert.deepEqual(await extractDocument({ filename: "feedback.pdf", bytes }), {
    format: "pdf",
    pages: [
      { page: 1, text: "Café feedback" },
      { page: 2, text: "" },
      { page: 3, text: "More discussion" },
    ],
  });
});

test("loads CMaps locally to extract Unicode from a predefined PDF encoding", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected network request"); });
  const bytes = makePdf(["BT /F1 12 Tf 50 700 Td <4e2d6587> Tj ET"], [
    "<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [4 0 R] >>",
    "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> >>",
  ]);
  const result = await extractDocument({ filename: "unicode.pdf", bytes });
  assert.deepEqual(result.pages, [{ page: 1, text: "中文" }]);
  assert.equal(fetch.mock.callCount(), 0);
});

test("provides useful errors for textless, broken and overlong PDFs", async () => {
  await assert.rejects(extractDocument({ filename: "scan.pdf", bytes: makePdf([""]) }), documentError("pdf_no_text"));
  await assert.rejects(extractDocument({ filename: "broken.pdf", bytes: Buffer.from("%PDF-1.4\n%%EOF") }), documentError("invalid_pdf"));
  await assert.rejects(
    extractDocument({ filename: "many-pages.pdf", bytes: makePdf(Array(81).fill("")) }),
    documentError("pdf_too_many_pages", 413),
  );
});

test("reports password-protected PDF files without prompting", async () => {
  // A synthetic one-page PDF encrypted with an AES-128 test password.
  const bytes = Buffer.from(
    "JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPDkwMWU5Yzc1Y2Y2ZjQ2YjI5N2JkM2VhNDVjZjRlNjA3NjFjY2U3N2NlYjNhMzAxODA0YmRlNzNkZDJhNjZhZmU+Cj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMQovS2lkcyBbIDQgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwKPj4KL01lZGlhQm94IFsgMC4wIDAuMCAxMDAgMTAwIF0KL1BhcmVudCAyIDAgUgo+PgplbmRvYmoKNSAwIG9iago8PAovViA0Ci9SIDQKL0xlbmd0aCAxMjgKL1AgNDI5NDk2NzI5MgovRmlsdGVyIC9TdGFuZGFyZAovTyA8Y2ZiNTJkMzIyZDc3YmEwNDM1N2E3ZGNhZjFlNjg3MWE3ZjQyNmJlYWE5YjFhYjVhODU5NDdkYmM2YTFkOTE3OT4KL1UgPDIxOWRlNjE4ZDE1ODQwZTU0MGE0ZTliZTQ5ZTM0OGFjMjhiZjRlNWU0ZTc1OGE0MTY0MDA0ZTU2ZmZmYTAxMDg+Ci9DRiA8PAovU3RkQ0YgPDwKL0F1dGhFdmVudCAvRG9jT3BlbgovQ0ZNIC9BRVNWMgovTGVuZ3RoIDE2Cj4+Cj4+Ci9TdG1GIC9TdGRDRgovU3RyRiAvU3RkQ0YKPj4KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMDAwMDAwMTEzIDAwMDAwIG4gCjAwMDAwMDAxNzIgMDAwMDAgbiAKMDAwMDAwMDIyMSAwMDAwMCBuIAowMDAwMDAwMzE1IDAwMDAwIG4gCnRyYWlsZXIKPDwKL1NpemUgNgovUm9vdCAzIDAgUgovSW5mbyAxIDAgUgovSUQgWyA8MzAzOTM1MzMzMTY2NjMzODYxMzczMDMxNjMzNzMwNjIzNzYzMzczMjMzMzAzMDM2MzgzNTM2MzIzNjM4NjQ2Mz4gPDMwMzkzNTMzMzE2NjYzMzg2MTM3MzAzMTYzMzczMDYyMzc2MzM3MzIzMzMwMzAzNjM4MzUzNjMyMzYzODY0NjM+IF0KL0VuY3J5cHQgNSAwIFIKPj4Kc3RhcnR4cmVmCjYyMgolJUVPRgo=",
    "base64",
  );
  await assert.rejects(extractDocument({ filename: "encrypted.pdf", bytes }), documentError("encrypted_pdf"));
});
