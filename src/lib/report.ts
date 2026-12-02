export interface ReportRow {
  path: string;
  size: number;
  status: string;
  error?: string;
}

function cell(value: string | number): string {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV with columns: path, size, status, error. */
export function buildCsv(rows: ReportRow[]): string {
  const lines = ["path,size,status,error"];
  for (const r of rows) lines.push([cell(r.path), cell(r.size), cell(r.status), cell(r.error ?? "")].join(","));
  return lines.join("\r\n");
}
