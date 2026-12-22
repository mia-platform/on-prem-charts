# Console

Chart: `charts/console` · Depends on: Keycloak, MongoDB, Redis

Installs the Console product, via the `mia-console` dependency chart.

> **Migrating an existing installation?** If you're installing this into a
> cluster that already runs Console v14.x, don't follow this page as-is —
> the `values.yaml` fields, the `userInfo` duplicate check, and the
> `helm upgrade` invocation all differ from a fresh install. See the
> [Migration Guide](../MIGRATION_GUIDE.md). This only applies to existing
> installations; a fresh install can follow this page directly.

## Install

```
helm dependency build charts/console
helm upgrade --install console charts/console \
  --namespace console --create-namespace \
  -f charts/console/values.yaml \
  -f <your-secrets-values-file> \
  charts/console
```

> **All-in-one layout:** install into the shared namespace
> (`--namespace default`). Console has **no** `values.all-in-one.yaml`
> overlay — the `mia-console` chart doesn't support `namespacePrefix`, so
> it keeps the unprefixed component names (`api-gateway`, `authtool-bff`,
> `swagger-aggregator`, `mcp-server`). Those names do collide with Services,
> Catalog, and AI Foundry, so this only works because all three of those are
> prefixed instead; Console is the one release allowed to stay unprefixed in
> a shared namespace. In the local `kind` setup that's
> `make 060_console_all_in_one`; see
> [Installation layouts](10-overview.md#installation-layouts).

## `values.yaml` reference

At root level, it is required a `imageCredentials` key with the following information:

| Field | Required | Description |
|---|---|---|
| `imagePullSecrets` | No if `imageCredentials` is present | Name of your image pull secret in the namespace Console is installed into (`console`, or the shared namespace in the all-in-one layout). |
| `imageCredentials` | No if `imagePullSecrets` is present | Definition of the Image Pull Secret to generate. Must include the `name` of the secret, an `username`, a `password`, a `mail` and the `registry` (which is the URL of the registry) |
| `bootstrapSuperadmin.enabled` | No | Defaults to `false`. When `true`, Helm post-install/post-upgrade hooks grant Console super-user and CMS permissions to the user identified by `bootstrapSuperadmin.firstLoginEmail` — see [Bootstrap](#bootstrap). |
| `bootstrapSuperadmin.firstLoginEmail` | Yes if `bootstrapSuperadmin.enabled` is `true` | Email of the bootstrap user. That user must have already logged in to Console at least once. |
| `mia-console` | Yes | Include all the configurations of the Console for the install |

The following configurations lives under the `mia-console` key.

| Field | Required | Description |
|---|---|---|
| `centralizedUserManagement.enabled` | No | `false` in this repository. With `true`, the Console users, groups, service accounts and roles move to Administration: see [Console Centralized User Management (Preview)](85-console-centralized-user-management.md). Turn it on only following that page, after the data migration. |
| `centralizedUserManagement.authzUrl` | Yes if `centralizedUserManagement.enabled` is `true` | The Services (homepage) URL. `console-bff` calls RBAC Management at `<authzUrl>/api`, and `access-control` resolves the caller's context against it. |
| `configurations.consoleUrl` / `cmsUrl` | Yes | Public URLs for Console and its CMS UI — the `IngressRoute` template derives its `Host()` rules from these, so changing them here is enough. |
| `configurations.keycloak.protocol` / `host` / `realm` / `extensibilityRealmName` | Yes | Where Console authenticates — must match your [Keycloak](30-keycloak.md)/[Keycloak Realms](40-keycloak-realms.md) setup. |
| `configurations.redis.hosts` / `username` / `tls` | Yes | Redis connection details (host/port list, auth username, whether to use TLS). |
| `configurations.mailSender.senderAddress` / `notifier` / `smtp.host` / `smtp.port` | Yes (if sending email) | SMTP configuration for notifications. |
| `configurations.audit` | No | Audit-log configuration; defaults are usually fine. |
| `configurations.enablePrometheusMetrics` | No | Enable if you scrape Prometheus metrics. |
| `configurations.crudEncryption` | No | ⚠️ Left commented out by default, meaning CRUD data is stored **unencrypted at rest** (see [Overview](10-overview.md#settings-not-suitable-for-production)). Not recommended for production — configure a real key provider (the chart supports GCP KMS; requires real GCP infrastructure: project, key ring, service account) before storing real data. |
| `configurations.assistant` | No | Console's built-in AI assistant. Disabled by default (`enabled: false`) — to enable it, provide your own LLM provider entries in `llms` and, if used, `embeddings` configuration. |

To have more details on the values you can update, please refer to the [JSON Schema of the Console chart](https://cdn.mia-platform.eu/runtime/platform/devops/console-helm-chart/15.2.3-beta.2/values.schema.json).

## Secrets

### Mia-Platform Docker Container Registry

It is expected that the secret containing the information to authenticate to the Mia-Platform
Docker Container Registry is created separately from the Chart. However, if you prefer to
include it during the install of the Console, you can use the `imageCredentials` key in the
[`values.yaml`](../charts/console/values.yaml) (there's already a suggested structure in the file).

If you already have a secret containing the info to connect to the Registry, you can use the
`imagePullSecrets` key. This key expects one or more values, suggesting that you can refer to
multiple sources, and each value should include a secret to connect to a Docker Container Registry.

### Additional Secrets

Secrets required to run the Console services (e.g. private keys and API keys) are
generated in this repository via [`charts/console/render_values.sh`](../charts/console/render_values.sh):

- **`configurations.redis.password`** and **`configurations.redis.tlsCACert`**
  — Redis auth password and the CA certificate to validate Redis's TLS
  certificate against.
- **`configurations.mailSender.smtp.username`/`password`** — SMTP
  credentials.
- **`configurations.mongodbUrl`** — MongoDB connection string (must include
  `replicaSet=rs0` if your MongoDB runs as a replica set) — also reused for
  `configurations.audit.envs.mongodbUrl`.
- **`configurations.filesCredentials`** — base64-encoded JSON credentials
  for Console's file-storage integration (empty object `{}` disables it in
  this repository).
- **`configurations.serviceAccountAuthProvider`** — `rsaPrivateKeyBase64`,
  `rsaPrivateKeyId`, `clientIdSalt`: key material Console uses to sign
- **`authtoolBff.keys`** — `privateKey`, `cookieSecret`,
  `redisTokenEncKey`: token/cookie encryption key material.
- **`extensibilityManagerService.keys.registrarPrivateKey`** — key used by
  Console's extensibility manager to register extensibility clients.
- **`centralizedUserManagement.secrets`** — `accessControlKeys.privateKey`
  and `consoleBffKeys.privateKey`: keys of the `console-access-control` and
  `console-iam` Keycloak clients, read only with
  `centralizedUserManagement.enabled: true`. This repository reuses the
  shared `client-private.pem`.
- **`configurations.assistant.keys`** — `azureLlmApiKey`, `github`: API
  service-account tokens it issues to other products.
  keys for the assistant integration, only meaningful if
  `configurations.assistant.enabled` is `true`.

Every value shown in this repository's `render_values.sh` other than the
Redis/Mongo/SMTP connection info is placeholder/fake dev material — replace
all of it with your own generated secrets.

You can tweak the file to include your own API Keys and passwords for already existing instances,
if you already have them (which will be the case in some cases, e.g. the AI API keys)

## Bootstrap

Out of the box, no user has administrative rights on Console. The chart
ships two optional Helm hook Jobs that promote one user, the bootstrap
user, to Console super-user. They are disabled by default
(`bootstrapSuperadmin.enabled: false`) because they need that user to
already exist in Console's `userinfo` collection, and a user only appears
there after their first login.

1. **Create the bootstrap user in Keycloak.** In the `mia-realm` realm (or
   the realm name you chose), create the user, or reuse the super-admin
   user from
   [Keycloak Realms: bootstrap the first super-admin](40-keycloak-realms.md#post-install-bootstrap-the-first-super-admin).
   Add the user to the **`products/console/guest`** group. Without this
   group the user can't access Console, so step 3 can't create their
   `userinfo` record.
2. **Install Console** as described in [Install](#install), leaving
   `bootstrapSuperadmin.enabled` set to `false`.
3. **Log in to Console once** with the bootstrap user. This creates the
   user's document in the `userinfo` collection.
4. **Enable the bootstrap** in
   [`charts/console/values.yaml`](../charts/console/values.yaml):

   ```yaml
   bootstrapSuperadmin:
     enabled: true
     firstLoginEmail: "admin@example.com" # the bootstrap user's email
   ```

   Then run the same `helm upgrade --install` command again.

On every install/upgrade where the bootstrap is enabled, the hooks run:

- `create-super-user-binding` sets the `super-users` binding (role
  `console-super-user`) to the bootstrap user. The Job overwrites the
  binding's subjects, so only this user is kept in it.
- `add-cms-permissions` adds the `console_cms` and `manage_users` groups
  to the bootstrap user, which grants CMS access and user management.

> ⚠️ If `firstLoginEmail` points to a user who has never logged in to
> Console, `create-super-user-binding` fails with `user <email> not found`,
> and the Helm release fails with it. Complete step 3 before enabling the
> bootstrap. Once the user is promoted, you can set
> `bootstrapSuperadmin.enabled` back to `false`.

## Verify

- `kubectl get pods -n console` — pods `Running`. (All-in-one layout:
  `kubectl get pods -n default -l app.kubernetes.io/instance=console`.)
- If you ran the [Bootstrap](#bootstrap), sign in as the bootstrap user
  and confirm you have super-user rights and can open the CMS.
- Visit the Console URL and confirm you can sign in via Keycloak.
- Sign in with the username/password of the user you created in the
  `mia-realm` realm (or the realm name you chose) (see
  [Keycloak Realms: bootstrap the first super-admin](40-keycloak-realms.md#post-install-bootstrap-the-first-super-admin)).
  The user must also be in the **`products/console/guest`** group to
  access Console. Membership in `products/authz/superadmin` alone isn't
  enough.
  Alternatively, the **Register** button on the login page lets anyone
  create a new user on the spot — those self-registered users only get
  regular (non-admin) permissions.
- Visit the CMS Console URL (`cmsUrl`) and confirm it loads.
