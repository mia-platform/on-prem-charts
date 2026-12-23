import { createReadStream, createWriteStream, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'

import { references } from '../catalog/catalog.ts'

// A backup is a folder of the backup dir:
//   manifest.json
//   mongo/<collection>.bson.gz     the BSON documents one after the other, as
//                                  mongodump does: EJSON would not round trip
//                                  documents holding keys like '$regex'
//   postgres/<table>.jsonl.gz      one row (row_to_json) per line

export type Manifest = {
  createdAt: string
  mongo?: { database: string, collections: Record<string, number> }
  // tables in insert order: referenced tables first
  postgres?: { schema: string, tables: { name: string, rows: number }[] }
}

// The collections the mongosh migration writes (references.json).
export const MONGO_COLLECTIONS = [references.tenant.collection]

export const readManifest = (dir: string): Manifest => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
export const writeManifest = (dir: string, manifest: Manifest) =>
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

// The most recent backup of the backup dir (folders are named after their date).
export const latestBackup = (backupDir: string): string | undefined =>
  readdirSync(backupDir)
    .filter((name) => statSync(join(backupDir, name)).isDirectory())
    .sort()
    .map((name) => join(backupDir, name))
    .at(-1)

export async function writeLines(file: string, lines: AsyncIterable<string>): Promise<void> {
  await pipeline(
    async function* () { for await (const line of lines) yield `${line}\n` },
    createGzip(),
    createWriteStream(file),
  )
}

export async function writeChunks(file: string, chunks: AsyncIterable<Uint8Array>): Promise<void> {
  await pipeline(chunks, createGzip(), createWriteStream(file))
}

// The BSON documents of a file written by writeChunks: each starts with its
// length, as a little endian int32.
export async function* readBsonDocuments(file: string): AsyncGenerator<Uint8Array> {
  let pending = Buffer.alloc(0)
  for await (const chunk of createReadStream(file).pipe(createGunzip())) {
    pending = Buffer.concat([pending, chunk as Buffer])
    while (pending.length >= 4 && pending.length >= pending.readInt32LE(0)) {
      const size = pending.readInt32LE(0)
      yield pending.subarray(0, size)
      pending = pending.subarray(size)
    }
  }
  if (pending.length) throw new Error(`${file}: truncated BSON document`)
}

export async function* readLines(file: string): AsyncGenerator<string> {
  const lines = createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity })
  for await (const line of lines) if (line) yield line
}

// Groups an async sequence in arrays of `size`.
export async function* batches<T>(items: AsyncIterable<T>, size: number): AsyncGenerator<T[]> {
  let batch: T[] = []
  for await (const item of items) {
    batch.push(item)
    if (batch.length === size) {
      yield batch
      batch = []
    }
  }
  if (batch.length) yield batch
}
