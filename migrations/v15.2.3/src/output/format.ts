// SQL formatting helpers, for a migration meant to be reviewed.

export const lit = (v: string | null | undefined): string =>
  v == null ? 'null' : `'${v.replaceAll("'", "''")}'`

export const arr = (vs: string[], indent: string): string =>
  vs.length === 0
    ? `'{}'::text[]`
    : `array[\n${vs.map((v) => `${indent}  ${lit(v)}`).join(',\n')}\n${indent}]::text[]`

export const json = (v: unknown, indent: string): string =>
  `${lit(JSON.stringify(v, null, 2).replaceAll('\n', `\n${indent}`))}::jsonb`

export const banner = (title: string) => `
-- ============================================================================
-- ${title}
-- ============================================================================
`

// A VALUES list with column-aligned rows; plain strings are emitted as
// comment lines between rows.
export type ValuesRow = string[] | string

export function values(rows: ValuesRow[], indent = '      '): string {
  const data = rows.filter((r): r is string[] => Array.isArray(r))
  const widths: number[] = []
  for (const row of data) row.forEach((cell, i) => { widths[i] = Math.max(widths[i] ?? 0, cell.length + 1) })

  const last = data.at(-1)
  return rows
    .map((row) => {
      if (typeof row === 'string') return `${indent}-- ${row}`
      const cells = row.map((cell, i) => i === row.length - 1 ? cell : `${cell},`.padEnd(widths[i] ?? 0))
      return `${indent}(${cells.join(' ')})${row === last ? '' : ','}`
    })
    .join('\n')
}

// A VALUES list with one cell per line, for rows holding multi-line cells
// (permission arrays, JSON payloads).
export function blocks(rows: string[][], indent = '      '): string {
  return rows
    .map((row) => `${indent}(\n${row.map((cell) => `${indent}  ${cell}`).join(',\n')}\n${indent})`)
    .join(',\n')
}

// Rows grouped under a comment line naming what they come from.
export function grouped<T>(items: T[], label: (item: T) => string, row: (item: T) => string[]): ValuesRow[] {
  const rows: ValuesRow[] = []
  let current: string | undefined
  for (const item of items) {
    const l = label(item)
    if (l !== current) rows.push(l)
    current = l
    rows.push(row(item))
  }
  return rows
}
