/** 浏览器端生成 CSV 并触发下载（阶段 2 错题/词汇导出；带 BOM 以便 Excel 正确识别中文） */
export function downloadCsv(filename: string, rows: Array<Array<string | number | null | undefined>>): void {
  const escapeCell = (value: string | number | null | undefined): string => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = rows.map((row) => row.map(escapeCell).join(',')).join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
