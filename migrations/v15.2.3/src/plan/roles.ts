import type { AuthzState } from '../authz/types.ts'
import { native } from '../catalog/catalog.ts'
import type { Role } from '../console/types.ts'
import { skip } from '../log.ts'
import type { RoleDefinition, SystemRoleRef } from './types.ts'

// The roles are provisioned by the rbac-management helm migrations, never by
// this migration: the Console roles and groups are only mapped to their names.
const nativeRoleName = (id: string) => `urn:mia-platform-internal:role:console:${id}`
const customRoleName = (id: string) => `urn:mia-platform-rbac:role:console:${id}`

// installation-wide permissions (e.g. console.root.company.create)
const isRootPermission = (permissionId: string) => permissionId.split('.').includes('root')

// Installation-wide groups the Console replaced with another one: their holders
// get the system role of the replacement. marketplace_admin "replaces the
// marketplace_cms as it has been removed in favor of using the Company Software
// Catalog and miactl" (native.json, and the description of its system role).
const REPLACED_GROUPS: Record<string, string> = {
  marketplace_cms: 'marketplace_admin',
}

// The installation-wide groups (userinfo.groups) were replaced by system roles
// named after them in kebab case, the leading underscores dropped:
// manage_users -> urn:mia-platform-internal:role:console:manage-users,
// __console_ai_analyst -> urn:mia-platform-internal:role:console:console-ai-analyst
export const groupRoleName = (group: string) =>
  nativeRoleName((REPLACED_GROUPS[group] ?? group).replace(/^_+/, '').replaceAll('_', '-'))

// The Console roles by roleId: the native ones (native.json) and the custom
// ones (created by users). Roles granting root permissions are system roles,
// the others tenant roles.
export function roleDefinitions(roles: Role[]): Map<string, RoleDefinition> {
  const definitions = new Map<string, RoleDefinition>()
  for (const r of native.roles) {
    definitions.set(r.id, { name: nativeRoleName(r.id), system: r.permissions.some(isRootPermission) })
  }
  for (const r of roles) {
    if (definitions.has(r.roleId)) continue
    if (r.creatorId === native.nativeCreator) skip(`role '${r.roleId}': created by ${native.nativeCreator} but not in native.json, mapped as custom`)
    const permissions = r.permissions ?? []
    const root = permissions.filter(isRootPermission)
    if (root.length && root.length < permissions.length) skip(`role '${r.roleId}': mixes root and company permissions, mapped as a system role`)
    definitions.set(r.roleId, { name: customRoleName(r.roleId), system: root.length > 0 })
  }
  return definitions
}

// What the migration can assign: the system roles by name, and the names of
// the role templates every migrated tenant gets its roles from.
export type AvailableRoles = { systemRoles: Map<string, SystemRoleRef>, tenantRoles: Set<string> }

export const availableRoles = (authz: AuthzState): AvailableRoles => ({
  systemRoles: new Map(authz.systemRoles.map((r) => [r.name, r])),
  tenantRoles: authz.roleTemplates,
})
