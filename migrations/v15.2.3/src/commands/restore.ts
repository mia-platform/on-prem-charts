import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { BSON } from 'mongodb'

import { config } from '../config.ts'
import { connectMongo, connectPostgres } from '../db.ts'
import { info } from '../log.ts'
import { batches, latestBackup, type Manifest, readBsonDocuments, readLines, readManifest } from './backup-files.ts'

// Replaces each collection's documents with the backed up ones (indexes are
// kept). Collection by collection: not atomic as a whole.
async function restoreMongo(dir: string, mongo: NonNullable<Manifest['mongo']>) {
  const client = await connectMongo(config.mongoUrl!)
  try {
    const db = client.db()
    if (db.databaseName !== mongo.database) throw new Error(`backup of database '${mongo.database}', connected to '${db.databaseName}'`)
    for (const name of Object.keys(mongo.collections)) {
      const collection = db.collection(name)
      const { deletedCount } = await collection.deleteMany({})
      let restored = 0
      for await (const batch of batches(readBsonDocuments(join(dir, 'mongo', `${name}.bson.gz`)), 1000)) {
        // values kept as their BSON types (Int32, Long, Double...) to be written back as such
        const docs = batch.map((bytes) => BSON.deserialize(bytes, { promoteValues: false }))
        const { insertedCount } = await collection.insertMany(docs, { ordered: false })
        restored += insertedCount
      }
      info(`${name}: ${deletedCount} documents deleted, ${restored} restored`)
    }
  } finally {
    await client.close()
  }
}

// Replaces the content of every backed up table, in one transaction. Rows keep
// their ids, then the identity sequences continue after the highest one. The
// tables' triggers do run: e.g. each restored tenant queues its configuration
// sync job again.
async function restorePostgres(dir: string, postgres: NonNullable<Manifest['postgres']>) {
  const client = await connectPostgres(config.postgresUrl!)
  try {
    await client.query('begin')
    const table = (name: string) => `${client.escapeIdentifier(postgres.schema)}.${client.escapeIdentifier(name)}`
    await client.query(`truncate table ${postgres.tables.map((t) => table(t.name)).join(', ')}`)
    for (const { name } of postgres.tables) {
      // generated columns are computed again
      const { rows: columns } = await client.query<{ name: string, identity: boolean }>(`
        select attname as name, attidentity <> '' as identity
          from pg_attribute
         where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = ''
         order by attnum`, [table(name)])
      const list = columns.map((c) => client.escapeIdentifier(c.name)).join(', ')
      let restored = 0
      for await (const batch of batches(readLines(join(dir, 'postgres', `${name}.jsonl.gz`)), 500)) {
        const { rowCount } = await client.query(
          `insert into ${table(name)} (${list}) overriding system value
           select ${list} from json_populate_recordset(null::${table(name)}, $1::json)`,
          [`[${batch.join(',')}]`],
        )
        restored += rowCount ?? 0
      }
      for (const { name: column } of columns.filter((c) => c.identity)) {
        await client.query(
          `select setval(pg_get_serial_sequence($1, $2), coalesce((select max(${client.escapeIdentifier(column)}) from ${table(name)}), 0) + 1, false)`,
          [table(name), column],
        )
      }
      info(`${name}: ${restored} rows restored`)
    }
    await client.query('commit')
  } catch (err) {
    await client.query('rollback').catch(() => {})
    throw err
  } finally {
    await client.end()
  }
}

// Restores a backup, replacing the current content of its collections and
// tables. Without --yes only tells what it would do.
export async function restore() {
  const dir = config.from ?? (existsSync(config.backupDir) ? latestBackup(config.backupDir) : undefined)
  if (!dir) throw new Error(`no backup found in ${config.backupDir}`)
  const manifest = readManifest(dir)
  const mongo = config.mongo ? manifest.mongo : undefined
  const postgres = config.postgres ? manifest.postgres : undefined

  info(`backup ${dir} (${manifest.createdAt})`)
  if (mongo) info(`mongo ${mongo.database}: replaces ${Object.entries(mongo.collections).map(([c, n]) => `${c} (${n})`).join(', ')}`)
  if (postgres) info(`postgres ${postgres.schema}: replaces ${postgres.tables.map((t) => `${t.name} (${t.rows})`).join(', ')}`)
  if (!mongo && !postgres) throw new Error('nothing to restore')
  if (!config.yes) {
    info('dry run: pass --yes to restore')
    return
  }
  if (postgres) await restorePostgres(dir, postgres)
  if (mongo) await restoreMongo(dir, mongo)
  info('restored')
}
