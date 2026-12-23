export function parseCsvText(text: unknown): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], val = '', inQuotes = false;
  const str = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inQuotes) {
      if (ch === '"' && str[i + 1] === '"') {
        val += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        val += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(val.trim());
        val = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && str[i + 1] === '\n') i++;
        row.push(val.trim());
        if (row.some(cell => cell !== '')) rows.push(row);
        row = [];
        val = '';
      } else {
        val += ch;
      }
    }
  }
  if (val !== '' || row.length > 0) {
    row.push(val.trim());
    if (row.some(cell => cell !== '')) rows.push(row);
  }
  return rows;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [headers, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
}

export function downloadCsvFile(headers: string[], rows: unknown[][], filename: string): void {
  const url = URL.createObjectURL(new Blob([toCsv(headers, rows)], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
