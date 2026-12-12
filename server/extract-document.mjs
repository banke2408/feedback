import { createRequire } from "node:module";
import { dirname, extname, join, sep } from "node:path";
import { SaxesParser } from "saxes";
import yauzl from "yauzl";

export const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024;

const MAX_DOCUMENT_CHARACTERS = 120_000;
const MAX_PDF_PAGES = 80;
const MAX_DOCX_ENTRIES = 1_000;
const MAX_XML_DEPTH = 128;
const DOCX_PART_LIMITS = new Map([
  ["[Content_Types].xml", 256 * 1024],
  ["word/document.xml", 4 * 1024 * 1024],
]);
const WORD_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);
const OPC_CONTENT_TYPES = "http://schemas.openxmlformats.org/package/2006/content-types";
const WORD_DOCUMENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const SUPPORTED_FORMATS = new Set(["txt", "md", "pdf", "docx"]);
const PDF_SIGNATURE = Buffer.from("%PDF-");
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const COMPOUND_FILE_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const require = createRequire(import.meta.url);

export class DocumentExtractionError extends Error {
  constructor(code, message, statusCode = 422) {
    super(message);
    this.name = "DocumentExtractionError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function tooMuchText() {
  return new DocumentExtractionError(
    "document_text_too_long",
    "This document contains too much text. Split it into smaller files and upload one at a time.",
    413,
  );
}

function matchesSignature(bytes, signature) {
  return bytes.subarray(0, signature.length).equals(signature);
}

function decodeUnicode(bytes) {
  let encoding = "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

function plainText(bytes) {
  let text;
  try {
    text = decodeUnicode(bytes);
  } catch {
    throw new DocumentExtractionError("invalid_text_encoding", "Save text files as UTF-8 or UTF-16 with a byte-order mark and try again.");
  }
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/u.test(text)) {
    throw new DocumentExtractionError("invalid_text", "This file does not contain plain text. Upload a valid text, PDF, or Word document.");
  }
  return text.replace(/\r\n?|\f/g, "\n").trim();
}

function zipFromBuffer(bytes) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, { autoClose: false, lazyEntries: true, strictFileNames: true }, (error, zip) => {
      if (error) reject(error);
      else resolve(zip);
    });
  });
}

async function readZipPart(zip, entry, limit) {
  if (entry.uncompressedSize > limit) throw tooMuchText();
  if (entry.generalPurposeBitFlag & 1) {
    throw new DocumentExtractionError("encrypted_docx", "This Word document is encrypted. Upload an unlocked .docx file.");
  }
  const stream = await new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, entryStream) => {
      if (error) reject(error);
      else resolve(entryStream);
    });
  });
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw tooMuchText();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function readDocxParts(bytes) {
  const zip = await zipFromBuffer(bytes);
  try {
    if (zip.entryCount > MAX_DOCX_ENTRIES) {
      throw new DocumentExtractionError("docx_too_many_parts", "This Word document has too many internal files. Save a smaller copy and try again.", 413);
    }
    return await new Promise((resolve, reject) => {
      const parts = new Map();
      zip.on("error", reject);
      zip.on("end", () => resolve(parts));
      zip.on("entry", async (entry) => {
        try {
          const limit = DOCX_PART_LIMITS.get(entry.fileName);
          if (limit) {
            if (parts.has(entry.fileName)) throw new Error("Duplicate Word document part");
            parts.set(entry.fileName, await readZipPart(zip, entry, limit));
          }
          zip.readEntry();
        } catch (error) {
          reject(error);
        }
      });
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
}

function parseXml(bytes, { open, close, text }) {
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  parser.on("doctype", () => { throw new Error("Word document contains a document type declaration"); });
  parser.on("opentag", (tag) => {
    depth += 1;
    if (depth > MAX_XML_DEPTH) throw new Error("Word document XML nesting exceeded");
    open?.(tag, depth);
  });
  parser.on("closetag", (tag) => {
    close?.(tag, depth);
    depth -= 1;
  });
  if (text) {
    parser.on("text", text);
    parser.on("cdata", text);
  }
  parser.write(decodeUnicode(bytes)).close();
}

function hasWordContentType(bytes) {
  let isWordDocument = false;
  parseXml(bytes, {
    open(tag, depth) {
      if (
        depth === 2
        && tag.uri === OPC_CONTENT_TYPES
        && tag.local === "Override"
        && tag.attributes.PartName?.value === "/word/document.xml"
        && tag.attributes.ContentType?.value === WORD_DOCUMENT_TYPE
      ) {
        isWordDocument = true;
      }
    },
  });
  return isWordDocument;
}

function parseWordText(bytes) {
  const contents = [];
  let length = 0;
  let bodyDepth = 0;
  let paragraphCount = 0;
  let textDepth = 0;
  function append(value) {
    length += value.length;
    if (length > MAX_DOCUMENT_CHARACTERS) throw tooMuchText();
    contents.push(value);
  }
  parseXml(bytes, {
    open(tag, depth) {
      if (!WORD_NAMESPACES.has(tag.uri)) return;
      if (depth === 2 && tag.local === "body") bodyDepth = depth;
      if (!bodyDepth) return;
      if (tag.local === "p") paragraphCount += 1;
      if (!paragraphCount) return;
      if (tag.local === "t") textDepth = depth;
      if (tag.local === "tab") append("\t");
      if (tag.local === "br" || tag.local === "cr") append("\n");
    },
    close(tag, depth) {
      if (textDepth === depth) textDepth = 0;
      if (bodyDepth === depth) bodyDepth = 0;
      if (bodyDepth && WORD_NAMESPACES.has(tag.uri) && tag.local === "p") {
        paragraphCount -= 1;
        append("\n");
      }
    },
    text(value) {
      if (textDepth) append(value);
    },
  });
  return contents.join("").trim();
}

async function extractWord(bytes) {
  try {
    const parts = await readDocxParts(bytes);
    const types = parts.get("[Content_Types].xml");
    const document = parts.get("word/document.xml");
    if (!types || !document || !hasWordContentType(types)) throw new Error("Missing Word document parts");
    return parseWordText(document);
  } catch (error) {
    if (error instanceof DocumentExtractionError) throw error;
    throw new DocumentExtractionError("invalid_docx", "Could not read this Word document. Save it as a new .docx file and try again.");
  }
}

async function pdfPageText(page, limit) {
  const reader = page.streamTextContent().getReader();
  const pieces = [];
  let length = 0;
  let previousLineEnded = true;
  let finished = false;
  try {
    while (!finished) {
      const { done, value } = await reader.read();
      finished = done;
      if (done) break;
      for (const item of value.items) {
        if (typeof item.str !== "string") continue;
        const prefix = previousLineEnded || !item.str || /^\s/u.test(item.str) ? "" : " ";
        const piece = `${prefix}${item.str}${item.hasEOL ? "\n" : ""}`;
        length += piece.length;
        if (length > limit) throw tooMuchText();
        pieces.push(piece);
        previousLineEnded = item.hasEOL || /\s$/u.test(piece);
      }
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return pieces.join("").trim();
}

async function extractPdf(bytes) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // PDF.js selects its in-process worker in Node. Import it explicitly so deployment tracing includes it.
  await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const assets = dirname(require.resolve("pdfjs-dist/package.json"));
  const task = pdfjs.getDocument({
    data: Uint8Array.from(bytes),
    cMapUrl: `${join(assets, "cmaps")}${sep}`,
    standardFontDataUrl: `${join(assets, "standard_fonts")}${sep}`,
    useWorkerFetch: false,
    useSystemFonts: false,
    useWasm: false,
    disableFontFace: true,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new DocumentExtractionError("pdf_too_many_pages", `Upload a PDF with no more than ${MAX_PDF_PAGES} pages.`, 413);
    }
    const permissions = await pdf.getPermissions();
    if (permissions && !permissions.includes(pdfjs.PermissionFlag.COPY)) {
      throw new DocumentExtractionError("encrypted_pdf", "This PDF restricts text copying. Upload an unlocked copy that permits text extraction.");
    }
    const pages = [];
    let remaining = MAX_DOCUMENT_CHARACTERS;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const text = await pdfPageText(page, remaining);
      pages.push({ page: pageNumber, text });
      remaining -= text.length;
      page.cleanup();
    }
    if (!pages.some(({ text }) => text)) {
      throw new DocumentExtractionError(
        "pdf_no_text",
        "This PDF has no selectable text. If it is a scan, use OCR to add selectable text or upload a typed copy.",
      );
    }
    return pages;
  } catch (error) {
    if (error instanceof DocumentExtractionError) throw error;
    if (error?.name === "PasswordException") {
      throw new DocumentExtractionError("encrypted_pdf", "This PDF requires a password. Upload an unlocked copy.");
    }
    throw new DocumentExtractionError("invalid_pdf", "Could not read this PDF. Open it and save a new copy, then try again.");
  } finally {
    await task.destroy().catch(() => {});
  }
}

export async function extractDocument({ filename, bytes } = {}) {
  const format = typeof filename === "string" ? extname(filename).slice(1).toLowerCase() : "";
  if (!SUPPORTED_FORMATS.has(format)) {
    throw new DocumentExtractionError("unsupported_file_type", "Choose a .txt, .md, .pdf, or .docx document.", 415);
  }
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new DocumentExtractionError("empty_file", "This file is empty. Choose a document that contains feedback.");
  }
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    throw new DocumentExtractionError("file_too_large", "Upload a document no larger than 3 MB.", 413);
  }
  const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const startsWithPdf = matchesSignature(input, PDF_SIGNATURE);
  const startsWithZip = matchesSignature(input, ZIP_SIGNATURE);
  const startsWithCompoundFile = matchesSignature(input, COMPOUND_FILE_SIGNATURE);
  if (format === "pdf") {
    if (input.subarray(0, 1_024).indexOf(PDF_SIGNATURE) === -1) {
      throw new DocumentExtractionError("invalid_pdf", "This file does not look like a PDF. Choose a valid .pdf file.");
    }
    return { format, pages: await extractPdf(input) };
  }
  if (format === "docx" && startsWithCompoundFile) {
    throw new DocumentExtractionError("encrypted_docx", "This file is encrypted or uses an older Word format. Save an unlocked .docx copy and try again.");
  }
  if ((format === "docx" && !startsWithZip) || (format !== "docx" && (startsWithPdf || startsWithZip || startsWithCompoundFile))) {
    throw new DocumentExtractionError("file_type_mismatch", "The file contents do not match its extension. Choose the original document without renaming the extension.", 415);
  }
  const text = format === "docx" ? await extractWord(input) : plainText(input);
  if (text.length > MAX_DOCUMENT_CHARACTERS) throw tooMuchText();
  if (!text) throw new DocumentExtractionError("document_no_text", "This document does not contain readable text. Upload a typed or OCR-processed copy.");
  return { format, pages: [{ page: 1, text }] };
}
