const escapeCell = (value: string) => {
  // Excel／WPS 会把这些前缀解释为公式，即使用双引号包住 CSV 单元格也一样。
  const safe = /^\s*[=+\-@]/.test(value) || /^[\t\r]/.test(value) ? `'${value}` : value
  return `"${safe.replace(/"/g, '""')}"`
}

export function serializeCsv(rows: string[][]) {
  return '\ufeff' + rows.map((row) => row.map(escapeCell).join(',')).join('\n')
}
