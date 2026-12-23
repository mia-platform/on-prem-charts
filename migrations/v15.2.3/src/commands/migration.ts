import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { readAuthz } from '../authz/source.ts'
import { config, DEFAULT_ORGANIZATION } from '../config.ts'
import { readConsole } from '../console/source.ts'
import { readKeycloakSubjects } from '../keycloak/source.ts'
import { info, skipped } from '../log.ts'
import { mongoshMigration, mongoshRollback } from '../output/mongosh.ts'
import { migrationSql } from '../output/sql.ts'
import { plan as makePlan } from '../plan/plan.ts'
import type { Op } from '../plan/types.ts'

// Reads both databases (never writing to them) and generates the migrations.
// Every company becomes a tenant of the 'default' organization.
export async function migration() {
  info(`every company in the '${DEFAULT_ORGANIZATION}' organization`)

  const authz = await readAuthz(config.postgresUrl!, config.postgresSchema)
  const consoleData = await readConsole(config.mongoUrl!)
  const emails = [...new Set(consoleData.users.flatMap((u) => u.email ? [u.email.toLowerCase()] : []))]
  const keycloakSubjects = await readKeycloakSubjects(config.keycloak, emails)
  const { plan, duplicates } = makePlan(consoleData, authz, keycloakSubjects)

  const generatedAt = new Date().toISOString()
  const files = { sql: config.outSql, mongosh: config.outMongosh, rollback: config.outMongoshRollback }
  for (const file of [...Object.values(files), config.duplicatesReport]) mkdirSync(dirname(file), { recursive: true })
  writeFileSync(files.sql, migrationSql(plan, generatedAt))
  writeFileSync(files.mongosh, mongoshMigration(plan, generatedAt, files))
  writeFileSync(files.rollback, mongoshRollback(generatedAt, files))
  writeFileSync(config.duplicatesReport, `${JSON.stringify(duplicates, null, 2)}\n`)

  const newUsers = plan.principals.filter((p) => p.kind === 'user' && p.op === 'insert')
  const ops = (items: { op: Op }[]) => Object.fromEntries((['insert', 'update', 'unchanged'] as const)
    .map((op) => [op, items.filter((i) => i.op === op).length]))
  info('done', {
    files: Object.values(files),
    tenants: ops(plan.tenants),
    users: ops(plan.principals.filter((p) => p.kind === 'user')),
    newUsersFromKeycloak: newUsers.filter((p) => !p.managedBy).length,
    newUsersWithPlaceholder: newUsers.filter((p) => p.managedBy).length,
    serviceAccounts: ops(plan.principals.filter((p) => p.kind === 'service_account')),
    memberships: plan.memberships.length,
    groups: ops(plan.groups),
    groupMembers: plan.groupMembers.length,
    assignments: plan.assignments.filter((a) => 'principal' in a.assignee).length,
    groupAssignments: plan.assignments.filter((a) => 'group' in a.assignee).length,
    systemAssignments: plan.systemAssignments.length,
    duplicatedEmails: Object.keys(duplicates).length,
    skipped: skipped.length,
  })
}
