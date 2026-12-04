// Each page has a content stream, with offsets computed from the final byte encoding.
export function reportPdf(title: string, lines: string[]) {
  const pages: string[][] = [];
  const wrapped = lines.flatMap(line => {
    const rows: string[] = [];
    let current = '';
    for (const word of line.split(/\s+/)) {
      if (current.length + word.length >= 85) { rows.push(current); current = ''; }
      current += (current ? ' ' : '') + word;
    }
    rows.push(current);
    return rows;
  });
  for (let offset = 0; offset < Math.max(wrapped.length, 1); offset += 38) {
    pages.push(wrapped.slice(offset, offset + 38));
  }
  const escape = (text: string) => text.normalize('NFKD').replace(/[^ -~]/g, '').replace(/[()\\]/g, '\\$&');
  const chunks = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  for (const [i, page] of pages.entries()) {
    chunks.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`);
    const data = `BT /F1 18 Tf 48 790 Td (${escape(title)}) Tj /F1 11 Tf 18 TL T* T* ${page.map(line => `(${escape(line)}) Tj T*`).join('\n')} ET\n`;
    chunks.push(`<< /Length ${data.length} >>\nstream\n${data}endstream`);
  }
  const offsets = [0];
  let pdf = '%PDF-1.4\n';
  for (const [index, chunk] of chunks.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${chunk}\nendobj\n`;
  }
  const start = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}
