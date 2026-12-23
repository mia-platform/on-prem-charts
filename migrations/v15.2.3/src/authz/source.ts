import { connectPostgres } from '../db.ts'
import { info } from '../log.ts'
import type { AuthzState } from './types.ts'

// Reads the current rbac-management state, in a read-only transaction: the
// server itself refuses any write.
export async function readAuthz(url: string, schema: string): Promise<AuthzState> {
  const client = await connectPostgres(url)
  try {
    await client.query('begin transaction read only')
    await client.query(`set local search_path to ${client.escapeIdentifier(schema)}`)
    const rows = async <T>(label: string, sql: string): Promise<T[]> => {
      const { rows } = await client.query(sql)
      info(`read ${rows.length} ${label}`)
      return rows as T[]
    }

    const { rows: [{ present }] } = await client.query(
      `select count(*) = 2 as present
         from information_schema.tables
        where table_schema = $1 and table_name in ('system_roles', 'system_role_assignments')`,
      [schema],
    )

    const state: AuthzState = {
      hasSystemRoles: present,
      tenants: await rows('tenants', `
        select slug::text, organization, name, title, description from tenants`),
      principals: await rows('principals', `
        select slug::text, kind, issuer, subject, email, client_id as "clientId", client_name as "clientName",
               deleted_at is not null as deleted
          from principals
         order by id`),
      systemRoles: present
        ? await rows('system roles', `select slug::text, name from system_roles`)
        : [],
      roleTemplates: new Set((await rows<{ name: string }>('role templates', `
        select name from internal_resources where type = 'role'`)).map((r) => r.name)),
      groups: await rows('groups', `
        select g.slug::text, t.slug::text as tenant, g.name, g.title, g.description, g.managed_by as "managedBy"
          from groups g join tenants t on t.id = g.tenant_id`),
      memberships: new Set((await rows<{ k: string }>('tenant memberships', `
        select p.slug || ' ' || t.slug as k
          from principal_tenants pt
          join principals p on p.id = pt.principal_id
          join tenants t on t.id = pt.tenant_id`)).map((r) => r.k)),
      groupMembers: new Set((await rows<{ k: string }>('group members', `
        select g.slug || ' ' || p.slug as k
          from group_members gm
          join groups g on g.id = gm.group_id
          join principals p on p.id = gm.principal_id`)).map((r) => r.k)),
      roleAssignments: await rows('role assignments', `
        select t.slug::text as tenant, p.slug::text as principal, g.slug::text as "group", r.name as role,
               ra.applied_to_scopes as scopes
          from role_assignments ra
          join tenants t on t.id = ra.tenant_id
          join roles r on r.id = ra.role_id
          left join principals p on p.id = ra.principal_id
          left join groups g on g.id = ra.group_id`),
      systemRoleAssignments: new Set(present
        ? (await rows<{ k: string }>('system role assignments', `
            select p.slug || ' ' || r.slug as k
              from system_role_assignments sra
              join principals p on p.id = sra.principal_id
              join system_roles r on r.id = sra.role_id`)).map((r) => r.k)
        : []),
    }
    if (!present) info('system_roles / system_role_assignments missing: considered empty')
    return state
  } finally {
    await client.query('rollback').catch(() => {})
    await client.end()
  }
}
