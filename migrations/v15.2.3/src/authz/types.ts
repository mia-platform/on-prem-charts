// rbac-management rows, as read from PostgreSQL. Rows reference each other by
// slug, the stable identifier the migration works with.

export type Tenant = { slug: string, organization: string, name: string, title: string | null, description: string | null }
export type Principal = {
  slug: string
  kind: 'user' | 'service_account'
  issuer: string
  subject: string
  email: string | null
  clientId: string | null
  clientName: string | null
  // a tombstone (deleted_at set): never matched nor brought back
  deleted: boolean
}
export type SystemRole = { slug: string, name: string }
export type Group = {
  slug: string
  tenant: string
  name: string
  title: string | null
  description: string | null
  managedBy: string | null
}
// role: the role name, unique within its tenant
export type RoleAssignment = { tenant: string, principal: string | null, group: string | null, role: string, scopes: string[] }

export type AuthzState = {
  // false when the rbac-management version predates system roles: they are
  // then considered empty, and no system role assignment is migrated
  hasSystemRoles: boolean
  tenants: Tenant[]
  principals: Principal[]
  // provisioned by the helm migrations: the migration only assigns them
  systemRoles: SystemRole[]
  // names of the 'role' internal resources: the templates every tenant gets
  // its roles from (helm migrations), copied into the migrated tenants
  roleTemplates: Set<string>
  groups: Group[]
  // "<principal slug> <tenant slug>"
  memberships: Set<string>
  // "<group slug> <principal slug>"
  groupMembers: Set<string>
  roleAssignments: RoleAssignment[]
  // "<principal slug> <system role slug>"
  systemRoleAssignments: Set<string>
}
