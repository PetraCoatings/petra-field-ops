import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from "pdf-lib";

/**
 * Pulls the visible text out of a PDF made with the standard Helvetica font
 * (as the app's PDFs are), page by page in order: each page's content
 * streams are decoded with pdf-lib and the text-showing operators read.
 * Good enough for tests to check what's on the page.
 */
export async function pdfText(pdf: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdf, { ignoreEncryption: true });
  const lines: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const refs = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
    for (const ref of refs) {
      const stream = doc.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) continue;
      const content = Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
      for (const m of content.matchAll(/\[(.*?)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj|\(((?:\\.|[^\\)])*)\)\s*Tj/g)) {
        if (m[3] !== undefined) {
          lines.push(m[3].replace(/\\(.)/g, "$1"));
          continue;
        }
        const chunks = m[1] !== undefined ? [...m[1].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => x[1]) : [m[2]];
        lines.push(chunks.map((h) => Buffer.from(h, "hex").toString("latin1")).join(""));
      }
    }
  }
  return lines.join("\n");
}

/** Number of pages in the PDF. */
export function pdfPageCount(pdf: Buffer): number {
  return (pdf.toString("latin1").match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
}

/** Text with all spacing removed, for "is this phrase in the PDF?" checks that don't depend on line breaks. */
export function flat(text: string): string {
  return text.replace(/[\s\u00b7]+/g, "");
}
