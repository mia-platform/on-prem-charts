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

## Before you start

- Services and Console are on the chart versions of this branch
  (`services` `0.6.0-preview.1`, `mia-console` `15.2.3-beta.2`), with the
  flags off. See the [Migration Guide](../MIGRATION_GUIDE.md).
- The Services seed hooks are enabled (`seedAuthzResources`,
  `seedSystemRoles`, `seedBuiltinGroups`, `seedServiceAccounts`): they are in
  this repository.
- `services.products.console.enabled` is not set to `false` in
  `charts/services/values.yaml` (the chart default is `true`): otherwise
  step 1 does not seed the Console roles.
- For the data migration: the prerequisites listed in
  [its README](../migrations/v15.2.3/README.md#prerequisites).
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
`services-seed-builtin-groups-sql-job` hook jobs complete, then check in Home:

- **Administration → Settings**: the Console product is enabled. If it is
  not, an Organization Admin can enable it there. With `hooks.seedData`
  enabled, as in this repository, every Services upgrade replaces the product
  settings with the ones in `hooks.seedData.configurations`: if you use that
  hook, enable Console there too, or the change made in Home is lost;
- **Administration → System Roles** lists the Console system roles, such as
  Console Super User.

Do not go on to step 2 if one of the two is missing: the migration does not
check them, and the users would be migrated without access to the Console.

## Step 2. Migrate the Console data

The migration in [`migrations/v15.2.3`](../migrations/v15.2.3/README.md)
copies the Console users, groups, service accounts and role bindings into
the Services database, and links each Console Company to a tenant. It never
creates roles: it assigns the ones that step 1 seeded, so run it only after
step 1.

Follow the [Migration](../migrations/v15.2.3/README.md#migration) section
of its README: it covers the configuration, the backup, the generation, the
dry run and the apply. Keep the backup until you have checked the result:
the [rollback](#rollback) restores it.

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
- In Home, **Administration**: each Company has its tenant, with its users,
  groups and service accounts.

## Rollback

1. Upgrade Console with `centralizedUserManagement.enabled: false`. The
   version upgrader removes the `ENABLE_CENTRALIZED_USER_MANAGEMENT` feature,
   and the chart deploys the previous authorization services again. The
   migration never changes the Console user management data, so the Console
   finds it as it was before step 2. Changes made in centralized mode are not
   carried back.
2. Roll back the data as described in the
   [Rollback](../migrations/v15.2.3/README.md#rollback) section of the
   migration README. The RBAC Management data is shared with the other
   products: restoring it from the backup loses every change made after the
   backup, so restore it only right after the migration.
3. Upgrade Services with `consoleCentralizedUserManagement: false`. The
   seeds never delete, so the Console roles seeded in step 1 stay in RBAC
   Management, unused.
