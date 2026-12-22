# Console Centralized User Management (Preview)

Charts: `charts/services`, `charts/console` · Depends on: Keycloak Realms,
Services, Console already installed and running v15.2.3 of this repository's
charts

Centralized User Management moves the Console users, groups, service
accounts and roles to Administration, the RBAC Management of the
[Services](50-services.md) chart. For what changes for the users, see
[Centralized User Management](https://docs.mia-platform.eu/docs/requirements/installation-guidelines/console/self-hosted/centralized-user-management)
in the public documentation.

> **Preview, disabled by default.** The feature is behind two flags, both
> `false` in this repository: `services.consoleCentralizedUserManagement` in
> `charts/services/values.yaml` and
> `mia-console.centralizedUserManagement.enabled` in
> `charts/console/values.yaml`. Leave them off and nothing changes. Turning
> them on migrates data: follow the steps below in order, and keep the
> backups until you have checked the result.

> **Home and Administration are required.** The Console users, groups,
> service accounts and roles move to RBAC Management, so the feature needs
> the [Services](50-services.md) chart (Home, Administration, RBAC Management
> and its PostgreSQL database) and the `authz` product in the realm
> (`products.authz: true`), which declares the `mia:authz` client scopes the
> Console clients use. An installation that runs only Keycloak and the
> Console cannot enable it: it keeps the Console user management, with both
> flags off.

## How it works

| Chart | Flag | What the flag does |
|---|---|---|
| Services | `consoleCentralizedUserManagement: true` | The seed hooks seed the Console permissions, built-in roles (Company Owner, Project Admin, Maintainer, Developer, Reporter, Guest) and system roles (the former CMS groups, such as Console Super User) into RBAC Management. |
| Console | `centralizedUserManagement.enabled: true` | The chart deploys `access-control` and `console-bff`, and no longer deploys `authorization-service`, `rbac-standalone` and the `rbac-service` sidecar of the backend. The Console version upgrader turns on the `ENABLE_CENTRALIZED_USER_MANAGEMENT` feature of the Console instance. |

No new Keycloak client is needed. The clients the Console uses in
centralized mode, `console-iam` (used by `console-bff`),
`console-access-control` (used by `access-control`) and
`console-token-exchange` (used by `authtool-bff`), are declared by the realm
since `keycloak-realm-management` `0.1.48`, with `products.authz: true` and
`products.console: true` (see [Keycloak Realms](40-keycloak-realms.md)). They
authenticate with signed JWTs (`private_key_jwt`) against the Console JWKS,
see step 3. Leave `options.consoleCentralizedUserManagement` of the realms
as it is: it only drops the `console:guest` role mapping from the Console
client scopes, which RBAC Management does not use.
The `console-iam` service account is seeded in RBAC Management by
`hooks.seedServiceAccounts` whatever the value of the flag: do not add it to
`hooks.seedServiceAccounts.extraData`, which rejects an entry already in the
default `data`.

The organization migration (`001-organizations`) is not part of this
procedure: it moves the Keycloak organizations of the Mia-Platform PaaS into
RBAC Management. An on-premises installation has only the `default`
organization, which that migration never changes, and its system roles are
seeded by the Services chart.

## Before you start

- Services and Console are on the chart versions of this branch
  (`services` `0.6.0-preview.1`, `mia-console` `15.2.3-beta.2`), with the
  flags off. See the [Migration Guide](../MIGRATION_GUIDE.md).
- The Services seed hooks are enabled (`seedAuthzResources`,
  `seedSystemRoles`, `seedBuiltinGroups`, `seedServiceAccounts`): they are in
  this repository.
- For the data migration (`002-console-authz`): Node.js 22.18 or later,
  `mongosh`, network access to the Console MongoDB, to the RBAC Management
  PostgreSQL (the `authz` database) and to Keycloak, and a Keycloak client
  with the client credentials grant and the `realm-management` `view-users`
  role in the realm of the Console users.
- Plan a maintenance window: between step 2 and step 3 the Console still
  runs its own user management, so changes made to users and roles in that
  window are not migrated.

## Step 1. Services: seed the Console roles

In `charts/services/values.yaml`:

```yaml
services:
  consoleCentralizedUserManagement: true
```

Upgrade the release as in [Services](50-services.md#install). Check that the
`services-seed-authz-sql-job`, `services-seed-system-roles-sql-job` and
`services-seed-builtin-groups-sql-job` hook jobs complete: in Home, **Administration → System Roles** now lists the Console
system roles, such as Console Super User.

## Step 2. Migrate the Console data

The `002-console-authz` migration copies the Console users, groups, service
accounts and role bindings into RBAC Management, and links each Console
Company to a tenant. It never creates roles: it assigns the ones that step 1
seeded, so run it only after step 1. Its README lists the connection
settings (`CONSOLE_MONGODB_URL`, `RBAC_MANAGEMENT_POSTGRES_URL`,
`KEYCLOAK_URL`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`,
`KEYCLOAK_CLIENT_SECRET`, `USERS_ISS`, `SA_ISS`), read from a `.env` file
or from `ENV_FILE=.env.<env>`. Do not set `PAAS`: on-premises, every
Company goes into the `default` organization.

1. **Back up** the Console `tenants` collection and the RBAC Management
   tables:

   ```sh
   make backup ENV_FILE=.env.<env>
   ```

2. **Generate** the migration. It only reads the databases and Keycloak,
   and writes `migrations/migration.sql`, `migrations/migration.mongosh.js`,
   `migrations/migration.mongosh.rollback.js` and `migrations/duplicates.json`
   (users sharing an email, merged into one principal). Review them.

   ```sh
   make migration ENV_FILE=.env.<env>
   ```

3. **Dry-run** the SQL: it runs in one transaction, then rolls back.

   ```sh
   make apply DRY_RUN=1 ENV_FILE=.env.<env>
   ```

4. **Apply** the SQL to RBAC Management:

   ```sh
   make apply ENV_FILE=.env.<env>
   ```

5. **Apply** the MongoDB part, which writes the tenant of each Company
   (`externalTenantId`) into the Console `tenants` collection. It needs the
   tenants created by the SQL, so run it after step 4:

   ```sh
   mongosh "$CONSOLE_MONGODB_URL" --file migrations/migration.mongosh.js
   ```

Users that have no Keycloak user yet are created with a placeholder subject
and are bound to their Keycloak user by email at their first login.

## Step 3. Console: enable centralized mode

In `charts/console/values.yaml`:

```yaml
mia-console:
  centralizedUserManagement:
    enabled: true
    # The Services (homepage) URL
    authzUrl: "https://home.mia-platform.test"
```

With `authzUrl` set, `console-bff` calls RBAC Management at
`<authzUrl>/api` and `access-control` resolves the caller's context against
`authzUrl`. Set `centralizedUserManagement.consoleBff.config.authzBaseUrl`
or `centralizedUserManagement.rbacAuthzServiceUrl` only to override them.

Add the private keys of the two new clients to your secrets values file
(this repository's `charts/console/render_values.sh` reuses the shared
`client-private.pem`):

```yaml
mia-console:
  centralizedUserManagement:
    secrets:
      accessControlKeys:
        privateKey: |
          -----BEGIN PRIVATE KEY-----
          ...
      consoleBffKeys:
        privateKey: |
          -----BEGIN PRIVATE KEY-----
          ...
```

The Console API gateway publishes the public keys of `authtool-bff`,
`access-control` and `console-bff` at `<consoleUrl>/.well-known/jwks.json`,
the JWKS URL of the Console clients in Keycloak, so no change is needed in
the realm.

The two new services use images that are not in the bill of materials of
the release notes, because the feature is disabled by default:
`nexus.mia-platform.eu/platform/auth/access-control/ext-authz:0.5.0-nocache`
and `nexus.mia-platform.eu/platform/console/bff:0.1.0`. If you mirror the
images in your own registry, add them first.

Upgrade the release as in [Console](80-console.md#install).

## Verify

- `kubectl get pods -n console`: `access-control` and `console-bff` are
  running, `authorization-service` and `rbac-standalone` are gone.
- Log in to the Console: the Companies show the same members and roles as
  before. The User Management sections of the CMS are no longer shown.
- In Home, **Administration**: each Company has its tenant in the
  `default` organization, with its users, groups and service accounts.

## Rollback

1. Restore the backup taken in step 2 (both the Console `tenants`
   collection and the RBAC Management tables):

   ```sh
   make restore ENV_FILE=.env.<env>          # reports what it would restore
   make restore YES=1 ENV_FILE=.env.<env>    # restores it
   ```

   `FROM=<dir>` picks a backup other than the latest, and
   `ONLY=mongo|postgres` restores a single database. To undo only the
   MongoDB part, run
   `mongosh "$CONSOLE_MONGODB_URL" --file migrations/migration.mongosh.rollback.js`.

2. Upgrade Console with `centralizedUserManagement.enabled: false`. The
   version upgrader removes the `ENABLE_CENTRALIZED_USER_MANAGEMENT` feature,
   and the chart deploys the previous authorization services again.
3. Upgrade Services with `consoleCentralizedUserManagement: false`. The
   seeds never delete, so the Console roles seeded in step 1 stay in RBAC
   Management, unused.
