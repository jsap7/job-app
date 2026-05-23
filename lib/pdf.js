// Client-side PDF text extraction using pdfjs-dist.
// Imported dynamically so pdfjs never loads during SSR.

export async function extractPdfText(file) {
  const pdfjs = await import("pdfjs-dist");

  // Pin the worker to the exact installed version to avoid version skew.
  pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

  const data = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data }).promise;

  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ");
    pages.push(text);
  }

  await pdf.destroy();
  return pages.join("\n\n").replace(/[ \t]+\n/g, "\n").trim();
}
