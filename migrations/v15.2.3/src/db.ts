import { MongoClient } from 'mongodb'
import pg from 'pg'

// Like psql's default sslmode=prefer: SSL when the server supports it (without
// verifying its certificate), plain otherwise. An explicit sslmode in the url wins.
export async function connectPostgres(url: string): Promise<pg.Client> {
  const connect = async (ssl?: { rejectUnauthorized: false }) => {
    const client = new pg.Client({ connectionString: url, ssl })
    await client.connect()
    return client
  }
  if (new URL(url).searchParams.has('sslmode')) return connect()
  try {
    return await connect({ rejectUnauthorized: false })
  } catch (err) {
    if (!/does not support SSL/i.test(String(err))) throw err
    return connect()
  }
}

export async function connectMongo(url: string): Promise<MongoClient> {
  const client = new MongoClient(url, { readPreference: 'secondaryPreferred', serverSelectionTimeoutMS: 30_000 })
  await client.connect()
  return client
}

// libpq takes server settings as `options=-c name=value`: the schema is set by
// the script instead, so any `options` of the url is dropped
export const postgresUrl = (url: string) => {
  const parsed = new URL(url)
  parsed.searchParams.delete('options')
  return parsed.toString()
}
