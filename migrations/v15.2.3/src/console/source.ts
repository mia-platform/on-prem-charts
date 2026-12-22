import type { Document } from 'mongodb'

import { connectMongo } from '../db.ts'
import { info } from '../log.ts'
import type { ConsoleData } from './types.ts'

// Reads the Console user management from MongoDB: read operations only.
// Soft-deleted (TRASH, DELETED) and DRAFT documents are left out, as the
// Console itself does.
export async function readConsole(url: string): Promise<ConsoleData> {
  const client = await connectMongo(url)
  try {
    const db = client.db()
    const live = async <T>(collection: string, projection: string[]): Promise<T[]> => {
      const docs = await db.collection(collection)
        .find({ __STATE__: 'PUBLIC' }, { projection: Object.fromEntries(projection.map((f) => [f, 1])) })
        .sort({ _id: 1 })
        .toArray()
      info(`read ${docs.length} ${collection}`)
      return docs.map((d: Document) => ({ ...d, _id: String(d._id) }) as T)
    }

    return {
      companies: await live('tenants', ['tenantId', 'name', 'description']),
      projects: await live('projects', ['projectId', 'tenantId']),
      users: await live('userinfo', ['email', 'name', 'username', 'groups']),
      serviceAccounts: await live('m2m-clients', ['clientId', 'name', 'metadata.tenantId']),
      roles: await live('roles', ['roleId', 'name', 'description', 'permissions', 'creatorId']),
      groups: await live('groups', ['name', 'description', 'tenantId', 'members']),
      bindings: await live('bindings', ['bindingId', 'subjects', 'groups', 'roles', 'permissions', 'resource']),
    }
  } finally {
    await client.close()
  }
}
