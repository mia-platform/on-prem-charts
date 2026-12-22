import { config, DEFAULT_ORGANIZATION } from '../config.ts'
import { skipped } from '../log.ts'
import type { Assignment, Op, Plan, PlannedTenant } from '../plan/types.ts'
import { banner, grouped, lit, values } from './format.ts'

const count = (items: { op: Op }[], op: Op) => items.filter((i) => i.op === op).length

const section = (title: string, statements: (string | false)[]) => {
  const sql = statements.filter(Boolean) as string[]
  return `${banner(title)}${sql.length ? sql.join('\n\n') : '-- nothing to do'}\n`
}

const changes = (items: { op: Op }[]) =>
  `${count(items, 'insert')} to insert, ${count(items, 'update')} to update, ${count(items, 'unchanged')} unchanged`

const tenantLabel = (t: PlannedTenant) => `${t.organization} / ${t.name}`

function tenantsSql(plan: Plan): string {
  const inserts = plan.tenants.filter((t) => t.op === 'insert')
  const updates = plan.tenants.filter((t) => t.op === 'update')
  return section(`tenants: ${changes(plan.tenants)} (Console companies)`, [
    inserts.length > 0 && `insert into "tenants" ("slug", "organization", "name", "title", "description")
values
${values(inserts.map((t) => [lit(t.slug), lit(t.organization), lit(t.name), lit(t.title), lit(t.description)]), '  ')};`,
    updates.length > 0 && `update "tenants" t
   set "title"       = v."title",
       "description" = v."description"
  from (
    values
${values(updates.map((t) => [lit(t.slug), lit(t.title), lit(t.description)]))}
  ) as v ("slug", "title", "description")
 where t."slug" = v."slug"::uuid;`,
  ])
}

function principalsSql(plan: Plan): string {
  const users = plan.principals.filter((p) => p.kind === 'user')
  const serviceAccounts = plan.principals.filter((p) => p.kind === 'service_account')
  const newUsers = users.filter((p) => p.op === 'insert')
  const newServiceAccounts = serviceAccounts.filter((p) => p.op === 'insert')
  const updatedServiceAccounts = serviceAccounts.filter((p) => p.op === 'update')
  return section(`user principals: ${changes(users)} (matched by email)`, [
    // a new user takes the id of its Keycloak user as subject; with none, its
    // real sub is unknown until it logs in: the subject is a placeholder and
    // managed_by tells rbac-management to find it by email then
    newUsers.length > 0 && `insert into "principals" ("slug", "kind", "issuer", "subject", "managed_by", "email", "name", "preferred_username")
values
${values(newUsers.map((p) => [lit(p.slug), `'user'`, lit(config.usersIss), lit(p.subject), lit(p.managedBy), lit(p.email), lit(p.name), lit(p.preferredUsername)]), '  ')};`,
  ]) + section(`service account principals: ${changes(serviceAccounts)} (issuer ${config.saIss})`, [
    newServiceAccounts.length > 0 && `insert into "principals" ("slug", "kind", "issuer", "subject", "client_id", "client_name")
values
${values(newServiceAccounts.map((p) => [lit(p.slug), `'service_account'`, lit(config.saIss), lit(p.subject), lit(p.key), lit(p.clientName)]), '  ')};`,
    updatedServiceAccounts.length > 0 && `update "principals" p
   set "client_id"   = v."client_id",
       "client_name" = v."client_name"
  from (
    values
${values(updatedServiceAccounts.map((p) => [lit(p.slug), lit(p.key), lit(p.clientName)]))}
  ) as v ("slug", "client_id", "client_name")
 where p."slug" = v."slug"::uuid;`,
  ])
}

function membershipsSql(plan: Plan): string {
  return section(`tenant memberships: ${plan.memberships.length} to insert`, [
    plan.memberships.length > 0 && `insert into "principal_tenants" ("principal_id", "tenant_id")
select p."id", t."id"
  from (
    values
${values(grouped(plan.memberships, (m) => m.label, (m) => [lit(m.principal.slug), lit(m.tenant.slug), lit(`${m.principal.key} in ${tenantLabel(m.tenant)}`)]))}
  ) as v ("principal", "tenant", "note")
  join "principals" p on p."slug" = v."principal"::uuid
  join "tenants" t on t."slug" = v."tenant"::uuid;`,
  ])
}

// A UUIDv7 per row (rbac-management paginates against UUIDv7 slugs): PostgreSQL
// < 18 has no uuidv7(), so the timestamp is laid over a random UUID.
const UUIDV7 = `encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
         placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6),
         52, 1), 53, 1), 'hex')::uuid`

// The roles of the migrated tenants come from the 'role' templates the helm
// migrations keep in internal_resources: rbac-management copies them into a
// tenant asynchronously (the sync_tenant job, after the tenant is committed),
// too late for the role assignments below. They are copied here the same way,
// within the transaction; the job then finds them there and leaves them as
// they are (ON CONFLICT DO NOTHING on both sides).
function tenantRolesSql(plan: Plan): string {
  return section(`roles: copied from the role templates into the ${plan.tenants.length} migrated tenants, where missing`, [
    plan.tenants.length > 0 && `insert into "roles" ("slug", "tenant_id", "name", "title", "description", "allowed_resource_actions", "not_allowed_resource_actions")
select ${UUIDV7},
       t."id",
       ir."name",
       ir."payload"->>'title',
       ir."payload"->>'description',
       array(select jsonb_array_elements_text(case when jsonb_typeof(ir."payload"->'allowed_resource_actions') = 'array'
                                                   then ir."payload"->'allowed_resource_actions' else '[]'::jsonb end)),
       array(select jsonb_array_elements_text(case when jsonb_typeof(ir."payload"->'not_allowed_resource_actions') = 'array'
                                                   then ir."payload"->'not_allowed_resource_actions' else '[]'::jsonb end))
  from (
    values
${values(plan.tenants.map((t) => [lit(t.slug), lit(tenantLabel(t))]))}
  ) as v ("tenant", "note")
  join "tenants" t on t."slug" = v."tenant"::uuid
  join "internal_resources" ir on ir."type" = 'role'
    on conflict ("tenant_id", "name") do nothing;`,
  ])
}

function groupsSql(plan: Plan): string {
  const inserts = plan.groups.filter((g) => g.op === 'insert')
  const updates = plan.groups.filter((g) => g.op === 'update')
  return section(`groups: ${changes(plan.groups)} (Console groups of the migrated companies)`, [
    inserts.length > 0 && `insert into "groups" ("slug", "tenant_id", "name", "title", "description")
select v."slug"::uuid, t."id", v."name", v."title", v."description"
  from (
    values
${values(grouped(inserts, (g) => tenantLabel(g.tenant), (g) => [lit(g.slug), lit(g.tenant.slug), lit(g.name), lit(g.title), lit(g.description)]))}
  ) as v ("slug", "tenant", "name", "title", "description")
  join "tenants" t on t."slug" = v."tenant"::uuid;`,
    updates.length > 0 && `update "groups" g
   set "title"       = v."title",
       "description" = v."description"
  from (
    values
${values(updates.map((g) => [lit(g.slug), lit(g.title), lit(g.description)]))}
  ) as v ("slug", "title", "description")
 where g."slug" = v."slug"::uuid;`,
  ]) + section(`group members: ${plan.groupMembers.length} to insert`, [
    plan.groupMembers.length > 0 && `insert into "group_members" ("group_id", "principal_id")
select g."id", p."id"
  from (
    values
${values(grouped(plan.groupMembers, (m) => m.label, (m) => [lit(m.group.slug), lit(m.principal.slug), lit(m.principal.key)]))}
  ) as v ("group", "principal", "note")
  join "groups" g on g."slug" = v."group"::uuid
  join "principals" p on p."slug" = v."principal"::uuid;`,
  ])
}

function assignmentsSql(plan: Plan): string {
  const byPrincipal = plan.assignments.filter((a) => 'principal' in a.assignee)
  const byGroup = plan.assignments.filter((a) => 'group' in a.assignee)
  const row = (a: Assignment, assignee: { slug: string }, who: string) =>
    [lit(a.slug), lit(a.tenant.slug), lit(assignee.slug), lit(a.role), lit(a.scope), lit(who)]
  const statement = (items: Assignment[], column: 'principal_id' | 'group_id', table: 'principals' | 'groups', rows: string) =>
    `insert into "role_assignments" ("slug", "tenant_id", "${column}", "role_id", "applied_to_scopes")
select v."slug"::uuid, t."id", a."id", r."id", array[v."scope"]
  from (
    values
${rows}
  ) as v ("slug", "tenant", "assignee", "role", "scope", "note")
  join "tenants" t on t."slug" = v."tenant"::uuid
  join "${table}" a on a."slug" = v."assignee"::uuid
  -- left join: a role missing from the tenant fails the transaction (role_id not null)
  left join "roles" r on r."tenant_id" = t."id" and r."name" = v."role";`

  return section(`role assignments: ${byPrincipal.length} to insert (Console bindings)`, [
    byPrincipal.length > 0 && statement(byPrincipal, 'principal_id', 'principals', values(grouped(byPrincipal, (a) => a.label, (a) => {
      const { principal } = a.assignee as { principal: { slug: string, key: string } }
      return row(a, principal, principal.key)
    }))),
  ]) + section(`group role assignments: ${byGroup.length} to insert (Console bindings)`, [
    byGroup.length > 0 && statement(byGroup, 'group_id', 'groups', values(grouped(byGroup, (a) => a.label, (a) => {
      const { group } = a.assignee as { group: { slug: string, name: string } }
      return row(a, group, `group ${group.name}`)
    }))),
  ]) + section(`system role assignments: ${plan.systemAssignments.length} to insert (bindings without resource, userinfo.groups)`, [
    plan.systemAssignments.length > 0 && `insert into "system_role_assignments" ("slug", "principal_id", "role_id", "applied_to_scopes")
-- the whole platform: the policies check for '/' (an empty list matches none of them)
select v."slug"::uuid, p."id", r."id", array['/']
  from (
    values
${values(grouped(plan.systemAssignments, (a) => a.label, (a) => [lit(a.slug), lit(a.principal.slug), lit(a.role.name), lit(a.principal.key)]))}
  ) as v ("slug", "principal", "role", "note")
  join "principals" p on p."slug" = v."principal"::uuid
  -- left join: a missing system role fails the transaction (role_id not null)
  left join "system_roles" r on r."name" = v."role";`,
  ])
}

// Every row to insert or update was looked up in the database when the
// migration was generated: entities are inserted with plain inserts, so the
// transaction fails (and nothing is written) if the database changed since.
// Regenerate the migration then.
export function migrationSql(plan: Plan, generatedAt: string): string {
  return [
    `-- generated by console-authz-migration on ${generatedAt}`,
    `--   organization:     '${DEFAULT_ORGANIZATION}'`,
    `--   users issuer:     ${config.usersIss}`,
    `--   keycloak realm:   ${config.keycloak.realm}`,
    `--   service accounts: ${config.saIss}`,
    '--',
    '-- Generated against the current rbac-management database: entities are',
    '-- inserted or updated as they were found then. If the database changed',
    '-- since, the transaction fails as a whole: regenerate the migration.',
    '-- Apply it before the mongosh migration, which refers to the slugs below.',
    '-- Roles are never created nor changed: the Console roles are assigned as the',
    '-- roles the helm migrations provisioned, looked up by name.',
    ...(plan.hasSystemRoles ? [] : [
      '--',
      '-- WARNING: system_roles / system_role_assignments were missing: no system',
      '-- role is assigned.',
    ]),
    '',
    'begin;',
    '',
    `set local search_path to ${lit(config.postgresSchema).replaceAll("'", '"')};`,
    tenantsSql(plan),
    principalsSql(plan),
    membershipsSql(plan),
    tenantRolesSql(plan),
    groupsSql(plan),
    assignmentsSql(plan),
    'commit;',
    banner(`skipped: ${skipped.length}`).trimEnd(),
    ...skipped.map((s) => `-- ${s}`),
    '',
  ].join('\n')
}
