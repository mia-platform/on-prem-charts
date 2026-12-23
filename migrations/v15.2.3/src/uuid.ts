import { getRandomValues } from 'node:crypto'

// RFC 9562 UUIDv7: 48-bit unix timestamp in milliseconds, then random bits.
//
// rbac-management paginates its lists against a UUIDv7 snapshot taken at
// request time (slug <= now_v7), so every slug must be a UUIDv7 from the past:
// a random v4 one would mostly fall outside the listing. They are generated
// here rather than by the database, which may lack uuidv7() (PostgreSQL < 18).
export function uuidv7(): string {
  const bytes = getRandomValues(new Uint8Array(16))
  const timestamp = BigInt(Date.now())
  for (let i = 0; i < 6; i++) {
    bytes[i] = Number((timestamp >> BigInt(8 * (5 - i))) & 0xffn)
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70 // version 7
  bytes[8] = (bytes[8]! & 0x3f) | 0x80 // variant 10

  const hex = Buffer.from(bytes).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
