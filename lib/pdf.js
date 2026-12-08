// Reads a PDF in the browser (pdf.js). Returns one entry per visual line:
// { text, parts: [{ x, w, s }] }, keeping x positions so columns can be recognised.
// Nothing is uploaded: the file stays on the user's machine.

export async function pdfToLines(file, askPassword) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data: await file.arrayBuffer() });
  // Most bank statements are password-protected: ask for it (it never leaves the browser).
  task.onPassword = (update, reason) => {
    const pw = askPassword?.(reason);
    if (pw) update(pw); else task.destroy();
  };
  const doc = await task.promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const { items } = await page.getTextContent();
    lines.push(...groupLines(items));
  }
  return lines;
}

export function groupLines(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4], y = it.transform[5];
    const h = Math.abs(it.transform[3]) || 8;
    let row = rows.find(r => Math.abs(r.y - y) < Math.max(2, h * 0.45));
    if (!row) rows.push((row = { y, parts: [] }));
    row.parts.push({ x, w: it.width || 0, s: it.str });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map(r => {
    const parts = r.parts.sort((a, b) => a.x - b.x);
    return { text: parts.map(p => p.s).join('  '), parts };
  });
}
