import type { AuthzState } from '../authz/types.ts'
import { native } from '../catalog/catalog.ts'
import type { Group } from '../console/types.ts'
import { skip } from '../log.ts'
import { uuidv7 } from '../uuid.ts'
import { sameText, text } from './compare.ts'
import type { GroupMember, Membership, PlannedGroup, PlannedPrincipal, PlannedTenant, SystemAssignment, SystemRoleRef } from './types.ts'
import { groupRoleName } from './roles.ts'

// Group names follow the rules of the ones the homepage creates (lowercase
// letters, digits, '.' and '-'); the Console name becomes the title.
const toName = (name: string) => name
  .toLowerCase()
  .trim()
  .replace(/[^a-z0-9.-]/g, '-')
  .replace(/-+/g, '-')
  .replace(/^-/, '')
  .replace(/-$/, '')

// Console groups of a migrated company are created in its tenant, with their
// members, who also become members of the tenant. The installation-wide groups
// (no company) are native.json ones, migrated as system roles instead.
// Returns the groups by Console group _id.
export function planGroups(
  groups: Group[],
  tenants: Map<string, PlannedTenant>,
  users: PlannedPrincipal[],
  authz: AuthzState,
): { groups: Map<string, PlannedGroup>, members: GroupMember[], memberships: Membership[] } {
  const planned = new Map<string, PlannedGroup>()
  const members: GroupMember[] = []
  const memberships: Membership[] = []
  // names taken in each tenant: two Console names may map to the same one
  const taken = new Map<PlannedTenant, Set<string>>()
  const nativeGroups = new Set(native.groups.map((g) => g.name))

  for (const g of groups) {
    const owner = `group '${g.name}' (${g._id})`
    if (!g.tenantId) {
      if (!nativeGroups.has(g.name)) skip(`${owner}: no company and not a native group (native.json), not migrated`)
      continue
    }
    const tenant = tenants.get(g.tenantId)
    if (!tenant) {
      skip(`${owner}: company '${g.tenantId}' was not migrated`)
      continue
    }

    const names = taken.get(tenant) ?? new Set<string>()
    taken.set(tenant, names)
    const base = toName(g.name) || g._id
    let name = base
    for (let n = 2; names.has(name); n++) name = `${base}-${n}`
    if (name !== base) skip(`${owner}: name '${base}' already taken in tenant '${tenant.name}', migrated as '${name}'`)
    names.add(name)

    const existing = authz.groups.find((x) => x.tenant === tenant.slug && x.name === name)
    if (existing?.managedBy) {
      skip(`${owner}: group '${name}' of tenant '${tenant.name}' is managed by '${existing.managedBy}', not migrated`)
      continue
    }
    const description = text(g.description)
    const group: PlannedGroup = {
      op: !existing ? 'insert' : sameText(existing.title, g.name) && sameText(existing.description, description) ? 'unchanged' : 'update',
      slug: existing?.slug ?? uuidv7(),
      tenant,
      name,
      title: g.name,
      description,
    }
    planned.set(g._id, group)

    const label = `${tenant.name}: ${g.name}`
    const seen = new Set<PlannedPrincipal>()
    for (const member of g.members ?? []) {
      const principal = users.find((p) => p.ids.includes(member))
      if (!principal) {
        skip(`${owner}: member '${member}' is not a migrated user, membership not migrated`)
        continue
      }
      // users merged by email may be listed more than once
      if (seen.has(principal)) continue
      seen.add(principal)
      memberships.push({ label, principal, tenant })
      if (!authz.groupMembers.has(`${group.slug} ${principal.slug}`)) members.push({ label, group, principal })
    }
  }
  return { groups: planned, members, memberships }
}

// userinfo.groups holds the installation-wide groups of a user: each becomes an
// assignment of the system role that replaced it (helm migrations). A group
// with no such system role is not migrated.
export function planGroupRoleAssignments(
  users: PlannedPrincipal[],
  systemRoles: Map<string, SystemRoleRef>,
  authz: AuthzState,
): SystemAssignment[] {
  const assignments: SystemAssignment[] = []
  for (const principal of users) {
    // a replaced group and its replacement give the same role
    const assigned = new Set<string>()
    for (const group of principal.groups) {
      const name = groupRoleName(group)
      const role = systemRoles.get(name)
      if (!role) {
        skip(`user '${principal.key}': group '${group}': system role '${name}' missing from rbac-management, not migrated`)
        continue
      }
      if (assigned.has(role.slug) || authz.systemRoleAssignments.has(`${principal.slug} ${role.slug}`)) continue
      assigned.add(role.slug)
      assignments.push({ label: `userinfo.groups ${group}`, slug: uuidv7(), principal, role })
    }
  }
  return assignments
}
