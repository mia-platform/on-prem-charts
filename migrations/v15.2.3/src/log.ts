// Everything the migration could not carry over, listed at the end of the SQL.
export const skipped: string[] = []

export const skip = (reason: string) => {
  skipped.push(reason)
  console.error('[console-authz-migration] skip:', reason)
}

export const info = (...msg: unknown[]) => console.error('[console-authz-migration]', ...msg)
