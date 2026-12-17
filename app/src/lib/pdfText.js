// Read the text out of a text-based PDF, in the browser, for topic notes.
//
// Setup (once, in the app folder):   npm install pdfjs-dist
// Use:
//   import { pdfToText } from "./lib/pdfText";
//   const result = await pdfToText(file);          // file from <input type="file" accept="application/pdf">
//   if (result.scanned) → show "This PDF has no text (it's a scan or photos). Paste the text instead."
//   else save result.text to topic_notes (see docs/frontend-guide.md §5b)
//
// Only the TEXT is sent to Supabase, never the PDF file itself.
// Scanned PDFs / photos have no text layer, so they come back with scanned: true.

import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export const MAX_NOTE_CHARS = 30000; // same limit as the database
export const MAX_PDF_MB = 20;

/**
 * @param {File} file a PDF chosen by the student
 * @param {{ maxPages?: number }} [options]
 * @returns {Promise<{ text: string, pages: number, pagesRead: number, truncated: boolean, scanned: boolean }>}
 */
export async function pdfToText(file, { maxPages = 80 } = {}) {
  if (file.size > MAX_PDF_MB * 1024 * 1024) throw new Error(`PDF is larger than ${MAX_PDF_MB} MB`);
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    return await extractText(pdf, { maxPages });
  } finally {
    pdf.destroy();
  }
}

/** Works on any loaded pdf.js document (also used by the tests in Node). */
export async function extractText(pdf, { maxPages = 80, maxChars = MAX_NOTE_CHARS } = {}) {
  const pagesToRead = Math.min(pdf.numPages, maxPages);
  const pageTexts = [];
  for (let n = 1; n <= pagesToRead; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    let line = "";
    const lines = [];
    for (const item of content.items) {
      if (!("str" in item)) continue;
      line += item.str;
      if (item.hasEOL) { lines.push(line); line = ""; }
    }
    if (line) lines.push(line);
    pageTexts.push(lines.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n"));
    page.cleanup();
  }
  // \u0000 can't be stored in Postgres; other control characters are noise
  let text = pageTexts.filter(Boolean).join("\n\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  const scanned = letters < 20 * pagesToRead && letters < 200; // almost no text → scan / photos
  const truncated = text.length > maxChars || pdf.numPages > pagesToRead;
  if (text.length > maxChars) text = text.slice(0, maxChars);
  return { text, pages: pdf.numPages, pagesRead: pagesToRead, truncated, scanned };
}
