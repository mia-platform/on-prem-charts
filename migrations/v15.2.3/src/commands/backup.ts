import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { BSON } from 'mongodb'

import { config } from '../config.ts'
import { connectMongo, connectPostgres } from '../db.ts'
import { info } from '../log.ts'
import { MONGO_COLLECTIONS, type Manifest, writeChunks, writeLines, writeManifest } from './backup-files.ts'

// Tables of the schema in insert order (a table after the ones it references),
// without the migrations bookkeeping. The whole schema is saved: the tables the
// SQL migration writes are referenced, with cascading deletes, by others
// (invitations, permissions, ...) which a restore would otherwise lose.
export const TABLES_SQL = `
  with recursive
    tables as (
      select c.oid, c.relname
        from pg_class c
       -- partitioned tables as a whole: reading, truncating and inserting into them
       -- covers their partitions
       where c.relnamespace = $1::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
         and c.relname <> '_sqlx_migrations'
    ),
    depth (oid, depth) as (
      select t.oid, 0 from tables t
       union all
      select fk.conrelid, d.depth + 1
        from depth d
        join pg_constraint fk on fk.contype = 'f' and fk.confrelid = d.oid and fk.conrelid <> d.oid
       where d.depth < 20 -- in case of a cycle of foreign keys
    )
  select t.relname as name
    from tables t join depth d on d.oid = t.oid
   group by t.relname
   order by max(d.depth), t.relname`

async function backupMongo(dir: string): Promise<Manifest['mongo']> {
  const client = await connectMongo(config.mongoUrl!)
  try {
    const db = client.db()
    mkdirSync(join(dir, 'mongo'))
    const collections: Record<string, number> = {}
    for (const name of MONGO_COLLECTIONS) {
      let count = 0
      await writeChunks(join(dir, 'mongo', `${name}.bson.gz`), (async function* () {
        // documents as stored: no conversion of their values
        for await (const doc of db.collection(name).find({}, { batchSize: 1000, promoteValues: false })) {
          count++
          yield BSON.serialize(doc)
        }
      })())
      collections[name] = count
      info(`backed up ${count} documents of ${name}`)
    }
    return { database: db.databaseName, collections }
  } finally {
    await client.close()
  }
}

async function backupPostgres(dir: string): Promise<Manifest['postgres']> {
  const client = await connectPostgres(config.postgresUrl!)
  try {
    // a consistent snapshot of every table; the server refuses any write
    await client.query('begin transaction isolation level repeatable read read only')
    const schema = config.postgresSchema
    const { rows: names } = await client.query<{ name: string }>(TABLES_SQL, [schema])
    mkdirSync(join(dir, 'postgres'))
    const tables: { name: string, rows: number }[] = []
    for (const { name } of names) {
      const table = `${client.escapeIdentifier(schema)}.${client.escapeIdentifier(name)}`
      const { rows } = await client.query<{ row: string }>(`select row_to_json(t)::text as row from ${table} t`)
      await writeLines(join(dir, 'postgres', `${name}.jsonl.gz`), (async function* () { for (const r of rows) yield r.row })())
      tables.push({ name, rows: rows.length })
      info(`backed up ${rows.length} rows of ${name}`)
    }
    await client.query('rollback')
    return { schema, tables }
  } finally {
    await client.end()
  }
}

// Dumps the collections and tables the migrations may touch, reading only.
export async function backup() {
  const createdAt = new Date().toISOString()
  const dir = join(config.backupDir, createdAt.replaceAll(':', '-'))
  mkdirSync(dir, { recursive: true })
  const manifest: Manifest = { createdAt }
  if (config.mongo) manifest.mongo = await backupMongo(dir)
  if (config.postgres) manifest.postgres = await backupPostgres(dir)
  writeManifest(dir, manifest)
  info(`backup written to ${dir}`)
}
