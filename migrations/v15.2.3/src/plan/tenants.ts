import type { AuthzState, Tenant } from '../authz/types.ts'
import { DEFAULT_ORGANIZATION } from '../config.ts'
import type { Company } from '../console/types.ts'
import { uuidv7 } from '../uuid.ts'
import { sameText, text } from './compare.ts'
import type { PlannedTenant } from './types.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// The rbac-management tenant name of a company. A tenant name must never be a
// UUID (rbac-management resolves a UUID as a tenant slug, and a name and a slug
// both matching the same value make the context lookup fail), nor start with
// anything but a letter, so a UUID tenantId gets a prefix: deterministic, so a
// later run finds the tenant again, and with no possible collision.
const tenantName = (companyId: string) => (UUID.test(companyId) ? `company-${companyId.toLowerCase()}` : companyId)

// Console companies become tenants of the 'default' organization, named after
// the company tenantId. A company whose tenantId is the slug of an existing
// tenant was created from that tenant, and is linked to it. Returns them by
// company tenantId.
export function planTenants(companies: Company[], authz: AuthzState): Map<string, PlannedTenant> {
  const bySlug = new Map(authz.tenants.map((t) => [t.slug.toLowerCase(), t]))
  const tenants = new Map<string, PlannedTenant>()
  for (const c of companies) {
    const title = text(c.name)
    const description = text(c.description)

    const linked: Tenant | undefined = UUID.test(c.tenantId) ? bySlug.get(c.tenantId.toLowerCase()) : undefined
    const organization = linked?.organization ?? DEFAULT_ORGANIZATION
    const name = linked?.name ?? tenantName(c.tenantId)
    const existing = linked ?? authz.tenants.find((t) => t.organization === organization && t.name === name)

    tenants.set(c.tenantId, {
      op: !existing ? 'insert' : sameText(existing.title, title) && sameText(existing.description, description) ? 'unchanged' : 'update',
      slug: existing?.slug ?? uuidv7(),
      companyId: c.tenantId,
      organization,
      name,
      title,
      description,
    })
  }
  return tenants
}
