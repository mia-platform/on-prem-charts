import type { AuthzState } from '../authz/types.ts'
import type { ConsoleData, User } from '../console/types.ts'
import { planBindings, projectCompanies } from './bindings.ts'
import { planGroupRoleAssignments, planGroups } from './groups.ts'
import { planServiceAccounts, planUsers } from './principals.ts'
import { availableRoles, roleDefinitions } from './roles.ts'
import { planTenants } from './tenants.ts'
import type { Membership, Plan } from './types.ts'

// Compares the Console user management with the current rbac-management state
// and plans what to insert / update to bring the former into the latter. The
// roles are not migrated: the Console ones are mapped to those the helm
// migrations provisioned.
// keycloakSubjects: lowercased email -> Keycloak user id, the subject of new users.
export function plan(
  source: ConsoleData,
  authz: AuthzState,
  keycloakSubjects: Map<string, string>,
): { plan: Plan, duplicates: Record<string, User[]> } {
  const tenants = planTenants(source.companies, authz)
  const { users, duplicates } = planUsers(source.users, authz, keycloakSubjects)
  const { serviceAccounts, memberships: saMemberships } = planServiceAccounts(source.serviceAccounts, tenants, authz)

  const roles = roleDefinitions(source.roles)
  const available = availableRoles(authz)

  const { groups, members, memberships: groupMemberships } = planGroups(source.groups, tenants, users, authz)
  const { memberships: bindingMemberships, assignments, systemAssignments } = planBindings(source.bindings, {
    tenants,
    projects: projectCompanies(source.projects),
    principals: [...users, ...serviceAccounts],
    roles,
    available,
    groups,
    authz,
  })
  const groupAssignments = planGroupRoleAssignments(users, available.systemRoles, authz)

  // a principal is usually bound several times within the same tenant
  const memberships = new Map<string, Membership>()
  for (const m of [...saMemberships, ...bindingMemberships, ...groupMemberships]) {
    const key = `${m.principal.slug} ${m.tenant.slug}`
    if (!memberships.has(key) && !authz.memberships.has(key)) memberships.set(key, m)
  }

  return {
    duplicates,
    plan: {
      hasSystemRoles: authz.hasSystemRoles,
      tenants: [...tenants.values()],
      principals: [...users, ...serviceAccounts],
      memberships: [...memberships.values()],
      groups: [...groups.values()],
      groupMembers: members,
      assignments,
      // system assignments of the same principal and role from both sources
      systemAssignments: [...new Map([...systemAssignments, ...groupAssignments]
        .map((a) => [`${a.principal.slug} ${a.role.slug}`, a])).values()],
    },
  }
}
