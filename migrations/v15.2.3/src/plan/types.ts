// What the migration does to each rbac-management entity: every one carries
// its final slug (the existing one, or a new UUIDv7) so that the SQL and the
// mongosh migration agree on it before anything is written.

export type Op = 'insert' | 'update' | 'unchanged'

// A new user with no Keycloak user yet gets a placeholder subject, unique since
// (issuer, subject) is, and this managed_by: at its first login rbac-management
// finds it by issuer, email and managed_by, sets its sub and clears managed_by.
export const SUBJECT_PLACEHOLDER = '__SUBJECT_PLACEHOLDER__'
export const MIGRATION_MANAGER = 'paas-migration/002'

export type PlannedTenant = {
  op: Op
  slug: string
  companyId: string
  organization: string
  name: string
  title: string | null
  description: string | null
}

export type PlannedPrincipal = {
  op: Op
  slug: string
  kind: 'user' | 'service_account'
  // the email (users) or the clientId (service accounts)
  key: string
  // the Console identifiers referencing it: userinfo _ids (several when users
  // share an email) or the clientId
  ids: string[]
  // users only: the installation-wide groups of userinfo.groups (union over duplicates)
  groups: Set<string>
  // insert / update values
  subject: string
  // users only: MIGRATION_MANAGER while the subject is a placeholder
  managedBy: string | null
  email: string | null
  name: string | null
  preferredUsername: string | null
  clientName: string | null
}

// A Console role (or native group) and the rbac-management role it is assigned
// as: a system role when it grants installation-wide (root) permissions, a
// tenant role otherwise. Neither is created by the migration: they must have
// been provisioned (helm migrations), and are looked up by name.
export type RoleDefinition = { name: string, system: boolean }

// an existing rbac-management system role
export type SystemRoleRef = { slug: string, name: string }

export type PlannedGroup = {
  op: Op
  slug: string
  tenant: PlannedTenant
  name: string
  title: string
  description: string | null
}

// only the missing links are planned: existing ones are left as they are
export type Membership = { label: string, principal: PlannedPrincipal, tenant: PlannedTenant }
export type GroupMember = { label: string, group: PlannedGroup, principal: PlannedPrincipal }
export type Assignment = {
  label: string
  slug: string
  tenant: PlannedTenant
  assignee: { principal: PlannedPrincipal } | { group: PlannedGroup }
  // the tenant role name: the role itself is looked up in the tenant when applied
  role: string
  scope: string
}
export type SystemAssignment = { label: string, slug: string, principal: PlannedPrincipal, role: SystemRoleRef }

export type Plan = {
  hasSystemRoles: boolean
  tenants: PlannedTenant[]
  principals: PlannedPrincipal[]
  memberships: Membership[]
  groups: PlannedGroup[]
  groupMembers: GroupMember[]
  assignments: Assignment[]
  systemAssignments: SystemAssignment[]
}
