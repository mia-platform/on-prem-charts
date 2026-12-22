import type { AuthzState } from '../authz/types.ts'
import type { Binding, Project } from '../console/types.ts'
import { skip } from '../log.ts'
import { uuidv7 } from '../uuid.ts'
import { sameSet } from './compare.ts'
import type { AvailableRoles } from './roles.ts'
import type {
  Assignment,
  Membership,
  PlannedGroup,
  PlannedPrincipal,
  PlannedTenant,
  RoleDefinition,
  SystemAssignment,
} from './types.ts'

// Escape scope segments so a '/' inside an identifier cannot be mistaken for a
// path separator. '%' is escaped first to keep the encoding reversible.
const escapeSegment = (s: string) => s.replaceAll('%', '%25').replaceAll('/', '%2F')

// Resolves the binding resource to the owning company and the scope the role
// applies to: the company itself is '/', anything else '/<type>/<id>'.
function resolveResource(b: Binding, projects: Map<string, string>): { companyId: string, scope: string } | undefined {
  const type = b.resource?.resourceType
  const id = b.resource?.resourceId
  if (!type || !id) return undefined
  if (type === 'company') return { companyId: id, scope: '/' }

  // Console addresses an environment as '<projectId>:<envId>', a compound id
  // with no counterpart here: an environment is not a resource of its own, it
  // is one of a project. So the pair is split back apart and nested under the
  // project it belongs to, '/project/<projectId>/environment/<envId>', which
  // is the same '/project/<projectId>' a project-scoped binding produces, one
  // segment deeper. Anything that is not exactly two parts is not an
  // environment id and resolves to nothing, as an unknown project would.
  if (type === 'environment') {
    const parts = id.split(':')
    if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined
    const [projectId, environmentId] = parts
    const companyId = projects.get(projectId)
    if (!companyId) return undefined
    return {
      companyId,
      scope: `/project/${escapeSegment(projectId)}/environment/${escapeSegment(environmentId)}`,
    }
  }

  const companyId = projects.get(id)
  if (!companyId) return undefined
  return { companyId, scope: `/${escapeSegment(type)}/${escapeSegment(id)}` }
}

export type BindingContext = {
  tenants: Map<string, PlannedTenant>
  // project _id and projectId -> company tenantId
  projects: Map<string, string>
  principals: PlannedPrincipal[]
  // Console roleId -> definition
  roles: Map<string, RoleDefinition>
  // what rbac-management provides (helm migrations)
  available: AvailableRoles
  // Console group _id
  groups: Map<string, PlannedGroup>
  authz: AuthzState
}

export const projectCompanies = (projects: Project[]) => {
  const companies = new Map<string, string>()
  for (const p of projects) {
    if (!p.tenantId) continue
    companies.set(p._id, p.tenantId)
    if (p.projectId) companies.set(p.projectId, p.tenantId)
  }
  return companies
}

// Binding subjects are userinfo _ids for users and clientIds for service
// accounts, its groups Console group _ids. Bindings without a resource are
// installation-wide: their system roles become system role assignments. The
// others are resolved to a tenant: each subject becomes a tenant member, and
// each subject and group of that tenant gets one role assignment per role.
// Only missing assignments are planned. A role missing from rbac-management
// is reported for every grant it would have carried.
export function planBindings(bindings: Binding[], ctx: BindingContext): {
  memberships: Membership[]
  assignments: Assignment[]
  systemAssignments: SystemAssignment[]
} {
  const memberships: Membership[] = []
  const assignments: Assignment[] = []
  const systemAssignments: SystemAssignment[] = []
  // dedupe across bindings
  const seen = new Set<string>()
  const assigned = (tenant: string, assignee: { principal?: string, group?: string }, role: string, scope: string) =>
    ctx.authz.roleAssignments.some((ra) =>
      ra.tenant === tenant && ra.role === role && ra.principal === (assignee.principal ?? null)
      && ra.group === (assignee.group ?? null) && sameSet(ra.scopes, [scope]))

  for (const b of bindings) {
    const owner = `binding '${b.bindingId}'`
    const label = `binding ${b.bindingId}`
    if (b.permissions?.length) skip(`${owner}: direct permissions not migrated ${JSON.stringify(b.permissions)}`)

    const roles: { roleId: string, definition: RoleDefinition }[] = []
    for (const roleId of b.roles ?? []) {
      const definition = ctx.roles.get(roleId)
      if (definition) roles.push({ roleId, definition })
      else skip(`${owner}: unknown role '${roleId}'`)
    }

    const subjects: PlannedPrincipal[] = []
    for (const subject of b.subjects ?? []) {
      const principal = ctx.principals.find((p) => p.ids.includes(subject))
      if (principal) subjects.push(principal)
      else skip(`${owner}: subject '${subject}' is not a migrated user or service account`)
    }

    if (!b.resource) {
      if (b.groups?.length) skip(`${owner}: no resource, groups ${JSON.stringify(b.groups)} not migrated`)
      for (const { roleId, definition } of roles) {
        if (!definition.system) skip(`${owner}: role '${roleId}' is not a system role but the binding has no resource`)
      }
      const systemRoles = roles.filter(({ definition }) => definition.system)
      if (systemRoles.length === 0) skip(`${owner}: no resource and no system role to assign`)
      for (const { roleId, definition } of systemRoles) {
        if (!ctx.available.systemRoles.has(definition.name)) {
          skip(`${owner}: role '${roleId}': system role '${definition.name}' missing from rbac-management, not migrated for ${subjects.map((p) => p.key).join(', ') || 'no subject'}`)
        }
      }
      for (const principal of subjects) {
        for (const { definition } of systemRoles) {
          const role = ctx.available.systemRoles.get(definition.name)
          if (!role) continue
          const key = `system ${principal.slug} ${role.slug}`
          if (seen.has(key) || ctx.authz.systemRoleAssignments.has(`${principal.slug} ${role.slug}`)) continue
          seen.add(key)
          systemAssignments.push({ label, slug: uuidv7(), principal, role })
        }
      }
      continue
    }

    const resolved = resolveResource(b, ctx.projects)
    if (!resolved) {
      skip(`${owner}: cannot resolve company for resource ${JSON.stringify(b.resource)}`)
      continue
    }
    const tenant = ctx.tenants.get(resolved.companyId)
    if (!tenant) {
      skip(`${owner}: company '${resolved.companyId}' was not migrated`)
      continue
    }
    for (const { roleId, definition } of roles) {
      if (definition.system) skip(`${owner}: system role '${roleId}' bound to a resource, not migrated`)
    }
    const tenantRoles: string[] = []
    for (const { roleId, definition } of roles.filter(({ definition }) => !definition.system)) {
      if (ctx.available.tenantRoles.has(definition.name)) tenantRoles.push(definition.name)
      else skip(`${owner}: role '${roleId}': role template '${definition.name}' missing from rbac-management, not migrated`)
    }

    for (const principal of subjects) {
      memberships.push({ label, principal, tenant })
      for (const role of tenantRoles) {
        const key = `${tenant.slug} p:${principal.slug} ${role} ${resolved.scope}`
        if (seen.has(key) || assigned(tenant.slug, { principal: principal.slug }, role, resolved.scope)) continue
        seen.add(key)
        assignments.push({ label, slug: uuidv7(), tenant, assignee: { principal }, role, scope: resolved.scope })
      }
    }

    // groups only exist in the tenant of their company
    for (const groupId of b.groups ?? []) {
      const group = ctx.groups.get(groupId)
      if (!group) {
        skip(`${owner}: group '${groupId}' was not migrated`)
        continue
      }
      if (group.tenant !== tenant) {
        skip(`${owner}: group '${group.name}' of tenant '${group.tenant.name}' bound in tenant '${tenant.name}'`)
        continue
      }
      for (const role of tenantRoles) {
        const key = `${tenant.slug} g:${group.slug} ${role} ${resolved.scope}`
        if (seen.has(key) || assigned(tenant.slug, { group: group.slug }, role, resolved.scope)) continue
        seen.add(key)
        assignments.push({ label, slug: uuidv7(), tenant, assignee: { group }, role, scope: resolved.scope })
      }
    }
  }
  return { memberships, assignments, systemAssignments }
}
