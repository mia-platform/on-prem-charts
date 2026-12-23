# Services (Home + Authorization)

Chart: `charts/services` · Depends on: Keycloak Realms, AI Services, PostgreSQL (`authz`, `adk`)

This chart installs the platform homepage and the authorization (RBAC)
service that other products (AI Services, Catalog, AI Foundry) call to
check permissions.

Install [AI Services](45-ai-services.md) first: the homepage agent sends
its model calls through AI Services' AI gateway, chat attachments are
converted by its Docling, and the seed hooks register the AI Services
service accounts.

## Install

```
helm dependency build charts/services
helm upgrade --install services charts/services \
  --namespace services --create-namespace \
  -f charts/services/values.yaml \
  -f <your-secrets-values-file> \
  charts/services
```

> **All-in-one layout:** this chart shares component names (`api-gateway`,
> `authtool-bff`, `adk-be-app`, `access-control`, …) with Catalog and AI
> Foundry, so installing it into a shared namespace requires the
> `values.all-in-one.yaml` overlay, which sets `services.namespacePrefix:
> svc` and renames every resource to `svc-*`:
>
> ```
> helm upgrade --install services charts/services \
>   --namespace default --create-namespace \
>   -f charts/services/values.yaml \
>   -f charts/services/values.all-in-one.yaml \
>   -f <your-secrets-values-file> \
>   charts/services
> ```
>
> In the local `kind` setup that's `make 030_home_all_in_one`. See
> [Installation layouts](10-overview.md#installation-layouts).

## `values.yaml` reference

All configuration lives under the `services` key.

| Field | Required | Description |
|---|---|---|
| `url` | Yes | Public URL for the homepage. |
| `consoleCentralizedUserManagement` | No | `false` in this repository. With `true`, the seed hooks also seed the Console permissions, built-in roles and system roles: the Services part of [Console Centralized User Management (Preview)](85-console-centralized-user-management.md). Turn it on only following that page. |
| `authorizationServer.issuer` | Yes | The Keycloak realm issuer URL products authenticate against (`https://<keycloak-host>/realms/<realm>`). |
| `ingressRoute.enabled` | Yes (if using Traefik) | Disable and configure your own ingress otherwise. |
| `aiServicesClientId` | Yes | Audience of the token exchange towards AI Services (`ai-services-api`, the client the realm creates with the `aiServices` product). Used by `adk-be-app` to read the tenant's gateway key from the secret store. |
| `hooks.seedData.configurations.default.products` | Yes | The product tiles/URLs shown on the homepage — one entry per product you're installing, with its public URL. |
| `hooks.seedData.configurations.default.products.<product>.mcpServers` | No | MCP servers listed for that product (`name`, `title`, `url`, optional `auth: virtual-key` for servers reached with the tenant's AI gateway key). This repository registers the AI Foundry, memory and MCP gateway servers (AI Services), the Catalog MCP server and the Services MCP server. |
| `hooks.seedAuthzResources.enabled` / `seedSystemRoles.enabled` / `seedBuiltinGroups.enabled` | Yes | Seed the authorization resources, the tenant-independent system roles, and the built-in groups (with their role assignments, never members) of every tenant. `true` in this repository. They retry until the `rbac-management` migrations are applied. |
| `hooks.seedServiceAccounts.enabled` | Yes | Registers the system service accounts in Keycloak (as OIDC clients) and in the `authz` database. Runs last, as the `authz-registrar` client, reading its credential from the `rbac-management-keys` Secret. Clients that already exist are left untouched. |
| `hooks.seedServiceAccounts.products.<product>.url` | Yes | Public URL of each product a service account belongs to (`ai-foundry`, `ai-services`, `authz`, `catalog`, `console`, `flow`). The client's JWKS endpoint is derived as `<url>/.well-known/jwks.json`. A product left empty derives nothing, so its accounts are registered only if their client already exists in Keycloak. |
| `hooks.postgresConnectivityCheck.enabled` / `issuerConnectivityCheck.enabled` | No | Pre-flight checks that Postgres and the Keycloak issuer are reachable before the release goes on. `true` in this repository. |
| `secrets.adkBeAppKeys.enabled` / `authtoolBffKeys.enabled` / `rbacManagementKeys.enabled` | Yes | Toggles that gate the Secrets below. Set to `true` to have the chart render the Secret from these `values.yaml` fields, or `false` to reuse a Secret you manage outside the chart — see [Bringing your own Secret](#bringing-your-own-secret). |
| `telemetry.enabled` / `otelExporterOtlpEndpoint` / `otelExporterOtlpProtocol` | No | OpenTelemetry export of every component (`api-gateway`, `access-control`, `authtool-bff`, `rbac-management`, `adk-be-app`). On here, to AI Services' collector (`otel-collector.ai-services`, gRPC `4317`; `ais-otel-collector.default` in the all-in-one layout), which forwards traces to Langfuse and metrics to Prometheus. Set `enabled: false` if you run AI Services without observability. |
| `apiGateway.extraVirtualHosts` | Yes | Hostnames the internal API gateway should route for — must include your homepage hostname. |
| `apiGateway.docling.url` | Yes | AI Services' Docling route, `<ai-services url>/api/docling/`, used for chat attachments. Empty disables the route. |
| `adkBeApp.config.catalogApiUrl` | Yes | Public URL of the [Catalog](60-catalog.md) instance the homepage agent talks to. |
| `adkBeApp.config.aiGatewayEnabled` | Yes | Route the homepage agent's model calls through AI Services' AI gateway. `true` in this repository (and the chart default). |
| `adkBeApp.config.litellmProxyApiBase` | Yes (with the gateway on) | The AI gateway: `<ai-services url>/ai-gateway/`. |
| `adkBeApp.config.secretStoreBaseUrl` | Yes (with the gateway on) | AI Services URL. The agent reads the tenant's AI gateway key from the secret store there, with the caller's token exchanged for `aiServicesClientId`. The key is minted by AI Foundry, so the homepage agent can call a model only once AI Foundry has created it for the tenant. |
| `adkBeApp.config.otelExporterOtlpEndpoint` / `otelExporterOtlpProtocol` | No | Overrides the endpoint above for the agent runtime, which exports over OTLP/HTTP: the same collector on port `4318`, `http/protobuf`. Read only while `telemetry.enabled` is `true`. |

To have more details on the values you can update, please refer to the [JSON Schema of the Services chart](https://cdn.mia-platform.eu/runtime/platform/services/services-helm-chart/0.6.0-preview.1/values.schema.json).

## Secrets

This chart expects a Secret (this repository generates it via
`charts/services/render_values.sh` into `.local/secrets.yaml`) providing:

- **`adkBeAppKeys.postgresConnectionString`** — connection string to the
  shared `adk` Postgres database. (`googleApplicationCredentials` is left
  empty by default — set it if your Vertex AI integration needs a service
  account key.)
- **`authtoolBffKeys`** — `tokenEncKey`, `cookieSecret`, `privateKey`: key
  material for token/cookie encryption between products (shared across
  Catalog, Services, and AI Foundry — must be the same value in all three).
- **`rbacManagementKeys`** — `postgresConnectionString` for the `authz`
  Postgres database, and `privateKey`. The `seedServiceAccounts` hook reads
  both from the same Secret (`hooks.seedServiceAccounts.secretName` to use
  another one).

Generate your own values for these in your own secret-management approach
rather than reusing this repository's `.local/` dev key material — but keep
`authtoolBffKeys`'s key material identical across the Services, Catalog, and
AI Foundry installs, since they need to interoperate.

### Bringing your own Secret

Setting a `secrets.*.enabled` flag to `false` stops the chart from rendering
that Secret at all — instead, the pods read from a Secret of the same name
that must already exist in the release namespace, so you can manage it
through your own GitOps flow rather than through `values.yaml`. The
deployment's restart-on-change annotation adapts accordingly: with
`enabled: true` it hashes the rendered Secret, with `enabled: false` it
`lookup`s the existing one in-cluster and hashes that instead, so pods still
roll on a rotation.

The Secret must be named `<component>-keys` (`<namespacePrefix>-<component>-keys`
in the all-in-one layout, e.g. `svc-adk-be-app-keys`) and contain these keys,
matching the fields each chart-rendered Secret would otherwise hold:

- **`adk-be-app-keys`** (`secrets.adkBeAppKeys.enabled`):
  `postgresConnectionString` and `google-application-credentials.json`
- **`authtool-bff-keys`** (gated by `secrets.authtoolBffKeys.enabled`):
  `redis-token-enc.key`, `cookie-secret.key`, plus either `key.pem` (if
  `authtoolBff.config.tokenAuthMethod` is `private_key_jwt`) or
  `client-secret` (otherwise).
- **`rbac-management-keys`** (gated by `secrets.rbacManagementKeys.enabled`):
  `postgres-connection-string`, plus either `key.pem` or `client-secret` (same
  `tokenAuthMethod` rule as above).

## Verify

- `kubectl get pods -n services` — pods `Running`. (All-in-one layout:
  `kubectl get pods -n default -l app.kubernetes.io/instance=services`, or
  look for the `svc-` prefixed pods.)
- Visit the homepage URL and confirm you can sign in via Keycloak and see
  the product tiles configured in `hooks.seedData`.
- Sign in with the username/password of the user you created in the
  `mia-realm` realm (or the realm name you chose) (see
  [Keycloak Realms: bootstrap the first super-admin](40-keycloak-realms.md#post-install-bootstrap-the-first-super-admin)).
  Alternatively, the **Register** button on the login page lets anyone
  create a new user on the spot — those self-registered users only get
  regular (non-admin) permissions.

## Post-install: rename the default tenant

The seed data provisions a default tenant with a generic name and
description. If you'd rather not keep that default, you can rename it
through the api-portal exposed by the homepage, using the authorization
(RBAC) APIs:

1. **Open the api-portal.** From your homepage URL, go to
   `/documentations/api-portal` (e.g.
   `https://<your-homepage-url>/documentations/api-portal`).
2. **List the tenants.** Call `GET /api/authz/admin/tenants` and, in the
   response, find the default system tenant.
3. **Note its `id` and `version`.** Both values are needed to perform the
   update in the next step — the `version` acts as an optimistic-concurrency
   check, so it must match the tenant's current value or the patch will be
   rejected.
4. **Patch the tenant.** Call
   `PATCH /api/authz/admin/tenants/{tenantId}`, passing the `id` and
   `version` you just retrieved together with the `name` and `description`
   you want to assign to the tenant.

Once the patch succeeds, the new name and description are reflected
wherever the tenant is shown (e.g. in Catalog).
