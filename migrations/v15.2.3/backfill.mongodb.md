# MongoDB backfill

The mongosh migration (`migrations/migration.mongosh.js`) links the Console to
RBAC Management. It writes only what `src/catalog/references.json` lists: each
company gets its RBAC Management **tenant slug** in a new field.

## Companies → `externalTenantId`

| Collection | Field written | From |
|---|---|---|
| tenants | `externalTenantId` (new) | the tenant slug of the company's `tenantId` |

## Not touched

- every company `tenantId` / `companyId`: `tenants.externalTenantId` maps them
  to the tenant slug
- users and every user-related collection: `userinfo` and the user references
  (`assistant_history`, `deploy-history`, `favorites`, `feature-activations`,
  `user-notifications`, `webhook-history`, …) keep their values
- `groups`, `roles`, `bindings` and `permissions`: they are not used after the
  migration

## Rollback

Before writing a field, the migration saves its previous value in the
`authz_migration_backup` collection: `{ _id: { collection, path, document }, value }`,
without `value` when the field was missing (as `externalTenantId` is).
`migrations/migration.mongosh.rollback.js` restores the values, and removes the
fields that were missing. Running the migration a second time only touches what
is still to be migrated, and keeps the values saved the first time.

`make backup` also dumps the `tenants` collection (and the RBAC Management
tables) to `.bck/`, and `make restore` brings them back.
