---
sidebar_label: "🔐 Security Operations"
sidebar_position: 4
---

# Security operations

<Lead>

A pre-flight checklist for anyone deploying Continuum where more than one person can reach it. The platform delegates authentication to an ingress and owns authorization (see [Trust and tenancy](../architecture/trust-and-tenancy.md)); this page turns that contract into the concrete things an operator must do before exposing the platform beyond a single user.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="amber">Operator responsibility</Badge>
</Badges>

## Single-user mode

The `anonymous` default for `x-continuum-user-id` exists so one user can run the platform with `docker-compose` and no auth setup. In this mode:

- Owner scoping collapses to a single namespace (`anonymous`), because there is only one user.
- Cross-tenant 404s never fire, because there is only one tenant.
- Admin access is whatever `continuum.core.api-server.admin.groups` is set to — with it empty (the default) admin endpoints are a 404, which is safe for a single user who does not need them.

This is fine for a laptop or a single-user workstation. Do **not** expose a single-user deploy to a network where untrusted clients can reach it.

## Multi-user / production checklist

Before more than one person can reach the platform, work through this list. Each item is a must-do, not a nice-to-have.

| # | Must do | Why |
|---|---|---|
| 1 | Put an **authenticated ingress** in front that sets `x-continuum-user-id` (and `x-continuum-user-groups` for admin) from the authenticated session and **strips** any client-supplied value. | The platform trusts these headers blindly. If the ingress does not strip a client value, anyone can claim any user id or admin group. ([Trust and tenancy](../architecture/trust-and-tenancy.md#the-identity-contract)) |
| 2 | Set `continuum.core.api-server.admin.groups` (env `CONTINUUM_ADMIN_GROUPS`) to your real admin group(s). | With it empty, admin is a 404 (safe). But if the groups header is not stripped (item 1), a client can self-grant admin by sending any group name that matches. |
| 3 | Bring your own SSO ingress (e.g. Keycloak + OAuth2 Proxy, or your existing corporate auth). | There is **no** `continuum-sso` chart shipped in this repo — `charts/` contains only `continuum-infra`, `continuum-platform` and `continuum-quickstart`. Wire your own auth layer and point it at the headers above. |
| 4 | Secure **MQTT**: do not expose Mosquitto anonymously on a network reachable by untrusted clients. | Live run updates stream every tenant's run snapshots to `continuum/workflow/execution/{workflowId}/update`. The shipped Mosquitto config runs `allow_anonymous true`, and the workbench reaches `/mqtt` through the gateway. Authenticate Mosquitto or keep it strictly internal. ([MQTT gap](../architecture/trust-and-tenancy.md#1-mqtt-run-status)) |
| 5 | Restrict **worker deployment**: only trusted operators may register workers. | Node registration is an unauthenticated Kafka topic and last-registration-wins. A worker that re-registers a node id receives the inputs of any tenant whose workflow uses that node, including credentials executed on that worker. ([Registration gap](../architecture/trust-and-tenancy.md#2-node-registration-routing)) |
| 6 | Keep node-to-node data on the **object store**; do not try to optimize with worker-local shared volumes. | Workers are a shared, multi-tenant compute substrate keyed by node id. A worker's disk is ephemeral scratch; the shared data plane is MinIO/S3. Bypassing this breaks the shared-worker invariant. |

## What the platform does for you

The checklist above is not "the platform is insecure" — the platform owns a real authorization layer. Once the ingress sets identity, the platform enforces:

- **Owner scoping** on runs and schedules (`ContinuumOwnerContext` into Temporal headers, `requireOwned` on mutations, uniform 404 on cross-tenant reads).
- **Admin isolation**: admin endpoints are a 404 to non-admins and to everyone when no admin groups are configured.
- **Workbench authorization**: a Traefik ForwardAuth endpoint allows a workbench only to its owner.
- **Per-owner credentials**: a worker fetches secrets with the run owner's identity, not its own, so a shared worker cannot pull another owner's credentials.

See [Trust and tenancy](../architecture/trust-and-tenancy.md) for the full contract and the two cluster-internal paths (MQTT, node registration) that the ingress does not cover and that items 4 and 5 above address.
