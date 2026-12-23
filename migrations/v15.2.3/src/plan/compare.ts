// Helpers to tell whether an existing row already holds the planned values.

export const text = (v: string | null | undefined): string | null => (v == null || v === '' ? null : v)

export const sameText = (a: string | null | undefined, b: string | null | undefined) => text(a) === text(b)

export const sameSet = (a: string[], b: string[]) => {
  const sa = new Set(a)
  return sa.size === new Set(b).size && b.every((x) => sa.has(x))
}

// key order independent JSON
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]))
      : v

export const sameJson = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
