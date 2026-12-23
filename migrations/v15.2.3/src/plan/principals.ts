import type { AuthzState } from '../authz/types.ts'
import { config } from '../config.ts'
import type { ServiceAccount, User } from '../console/types.ts'
import { skip } from '../log.ts'
import { uuidv7 } from '../uuid.ts'
import { sameText, text } from './compare.ts'
import { MIGRATION_MANAGER, SUBJECT_PLACEHOLDER } from './types.ts'
import type { Membership, PlannedPrincipal, PlannedTenant } from './types.ts'

// Users are matched by email (any issuer, case insensitive) and left as they
// are when found: the identity provider owns them. Deleted principals
// (tombstones) are not matched. A missing one is created with the id of the
// Keycloak user with its email as subject; with no such Keycloak user, with a
// placeholder subject and managed_by MIGRATION_MANAGER, its real sub being
// unknown until it logs in.
// Users sharing an email (typically the same person through different
// providers) collapse into one principal. Returns the principals and the
// duplicated emails.
export function planUsers(users: User[], authz: AuthzState, keycloakSubjects: Map<string, string>): { users: PlannedPrincipal[], duplicates: Record<string, User[]> } {
  const byEmail = new Map<string, User[]>()
  for (const u of users) {
    if (!u.email) {
      skip(`user '${u._id}': no email`)
      continue
    }
    const email = u.email.toLowerCase()
    byEmail.set(email, [...(byEmail.get(email) ?? []), u])
  }

  const planned: PlannedPrincipal[] = []
  for (const [email, list] of byEmail) {
    const matches = authz.principals.filter((p) => p.kind === 'user' && !p.deleted && p.email?.toLowerCase() === email)
    if (matches.length > 1) skip(`user '${email}': ${matches.length} principals share the email, using the oldest`)
    const existing = matches[0]
    // a new user gets the id of its Keycloak user as subject, the sub of its tokens
    const keycloakSubject = existing ? undefined : keycloakSubjects.get(email)
    if (keycloakSubject) {
      const owner = authz.principals.find((p) => p.issuer === config.usersIss && p.subject === keycloakSubject)
      if (owner) {
        skip(`user '${email}': keycloak user ${keycloakSubject} is already principal ${owner.slug} (${owner.email ?? 'no email'}), not migrated`)
        continue
      }
    }
    // the oldest Console user provides name and username
    const [first] = list
    const slug = existing?.slug ?? uuidv7()
    planned.push({
      op: existing ? 'unchanged' : 'insert',
      slug,
      kind: 'user',
      key: email,
      ids: list.map((u) => u._id),
      groups: new Set(list.flatMap((u) => u.groups ?? [])),
      subject: existing?.subject ?? keycloakSubject ?? `${SUBJECT_PLACEHOLDER}:${slug}`,
      managedBy: existing || keycloakSubject ? null : MIGRATION_MANAGER,
      email,
      name: text(first?.name),
      preferredUsername: text(first?.username),
      clientName: null,
    })
  }
  const duplicates = Object.fromEntries([...byEmail].filter(([, list]) => list.length > 1))
  return { users: planned, duplicates }
}

// m2m clients become service account principals, identified by the
// configured issuer and their clientId, members of the tenant of their company.
// They are kept only until replaced by rbac-management service accounts: one
// deleted from rbac-management (a tombstone) is never brought back, nor is one
// whose company is not migrated (trashed or missing): it would be a principal with no tenant, nothing would ever
// replace it. One with no company at all is migrated, with no membership.
export function planServiceAccounts(
  serviceAccounts: ServiceAccount[],
  tenants: Map<string, PlannedTenant>,
  authz: AuthzState,
): { serviceAccounts: PlannedPrincipal[], memberships: Membership[] } {
  const planned = new Map<string, PlannedPrincipal>()
  const memberships: Membership[] = []
  for (const sa of serviceAccounts) {
    if (planned.has(sa.clientId)) {
      skip(`service account '${sa._id}': duplicate clientId '${sa.clientId}'`)
      continue
    }
    const companyId = sa.metadata?.tenantId
    const tenant = companyId ? tenants.get(companyId) : undefined
    if (companyId && !tenant) {
      skip(`service account '${sa.clientId}' (${sa.name ?? 'no name'}): company '${companyId}' is trashed or missing from the Console, not migrated`)
      continue
    }
    // (issuer, subject) is unique: whatever its kind, a principal there is this one
    const existing = authz.principals.find((p) => p.issuer === config.saIss && p.subject === sa.clientId)
    if (existing?.deleted) {
      skip(`service account '${sa.clientId}': deleted from rbac-management, not migrated`)
      continue
    }
    if (existing && existing.kind !== 'service_account') {
      skip(`service account '${sa.clientId}': principal ${existing.slug} with the same issuer and subject is a ${existing.kind}, not migrated`)
      continue
    }
    const clientName = text(sa.name)
    const principal: PlannedPrincipal = {
      op: !existing ? 'insert' : existing.clientId === sa.clientId && sameText(existing.clientName, clientName) ? 'unchanged' : 'update',
      slug: existing?.slug ?? uuidv7(),
      kind: 'service_account',
      key: sa.clientId,
      ids: [sa.clientId],
      groups: new Set(),
      subject: sa.clientId,
      managedBy: null,
      email: null,
      name: null,
      preferredUsername: null,
      clientName,
    }
    planned.set(sa.clientId, principal)
    if (tenant) memberships.push({ label: `service account ${sa.clientId}`, principal, tenant })
  }
  return { serviceAccounts: [...planned.values()], memberships }
}
