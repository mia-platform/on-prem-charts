import { readFileSync } from 'node:fs'

// The native Console entities and what the mongosh migration writes in the
// Console database: both found by analysing it, read statically.

export type NativeCatalog = {
  nativeCreator: string
  permissions: { id: string, description: string | null }[]
  roles: { id: string, title: string, description: string | null, permissions: string[] }[]
  groups: { name: string, title: string, description: string | null }[]
}

// Each company document (`collection`, identified by `key`) gets its tenant
// slug in `field`.
export type TenantField = { collection: string, key: string, field: string }

// Only the tenants are written: users and user-related collections are left
// untouched.
export type ReferenceCatalog = { tenant: TenantField }

const load = <T>(file: string): T => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))

export const native = load<NativeCatalog>('./native.json')
export const references = load<ReferenceCatalog>('./references.json')
