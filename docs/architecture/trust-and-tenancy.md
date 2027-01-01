---
sidebar_label: "🛡️ Trust and Tenancy"
sidebar_position: 9
---

# Trust and tenancy

<Lead>

Continuum does not implement authentication. It delegates identity to an ingress or auth layer in front of it, and owns **authorization** itself. This page is the contract between the platform and whatever sits in front of it: what the ingress must do, what the platform then enforces, and which paths the ingress does **not** cover.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="amber">Operator responsibility</Badge>
</Badges>

## The identity contract

Continuum identifies a user by a single header, `x-continuum-user-id`, that the ingress sets from the authenticated session. Admin endpoints use a second header, `x-continuum-user-groups`. Both are **trusted blindly**: the platform never validates them against a token, a session store or an OIDC issuer.

:::warning[The ingress must set and strip these headers]
The ingress / auth layer must **set** `x-continuum-user-id` (and `x-continuum-user-groups` for admin access) from the authenticated identity, and **strip** any value the client sent. If it does not strip a client-supplied value, anyone can claim any user id or any admin group. The admin controller's own contract says this plainly: *"the ingress / auth layer must set it from the authenticated identity and strip any value sent by the client, or anyone can claim a group"* (`AdminController.kt`).
:::

When the header is absent, every controller defaults `x-continuum-user-id` to `anonymous`. This is **intentional**: it lets a single user run the platform with `docker-compose` and no auth setup at all. `anonymous` is single-user mode. In a multi-user deployment the header must **always** be present; if it is not, every caller becomes the same `anonymous` user, owner-scoping collapses to one shared namespace, and the platform gives no warning that this has happened. There is no startup check that fails loud when the header is missing in a multi-user deploy — a misconfigured ingress silently disables the authz layer rather than rejecting requests.

## What the platform authorizes itself

Identity is delegated; authorization is not. The platform enforces these itself:

| Concern | How the platform enforces it | Source |
|---|---|---|
| Run and schedule ownership | The api-server sets a `ContinuumOwnerContext` from `x-continuum-user-id` and propagates it into Temporal headers before the run starts. Every schedule mutation is guarded by `requireOwned`. A run or schedule that does not belong to the caller returns a uniform **404** — the same answer as an unknown id — so a caller cannot enumerate other tenants' runs. | `WorkflowRunStarter.kt`, `WorkflowScheduleService.kt`, `partial-runs.md` |
| Admin endpoints | `x-continuum-user-groups` is intersected with `continuum.core.api-server.admin.groups` (env `CONTINUUM_ADMIN_GROUPS`). With no admin groups configured (the default) every admin endpoint returns **404 for any method and any `Accept`**, exactly as if it did not exist — an admin endpoint cannot be found by probing. | `AdminController.kt`, `application.yml` |
| Workbench access | The cluster-manager exposes `/api/v1/workbench/authorize` as a Traefik ForwardAuth endpoint. It allows (200) only when `x-continuum-user-id` owns the **running** workbench whose ingress host matches `X-Forwarded-Host`. The platform chart's `workbench-forward-auth` middleware forwards `x-continuum-user-id` to this check. | `WorkbenchController.kt`, `workbench-auth-middleware.yaml` |
| Credentials | A worker fetches a secret with `x-continuum-user-id` set to the **run owner**, not its own identity. A shared worker executing one owner's run therefore cannot pull another owner's credentials. | `CredentialFetcherService.kt` |

The platform chart already wires part of this contract: the `workbench-forward-auth` middleware forwards `x-continuum-user-id` to the authorize endpoint. The api-server and cluster-manager CORS configs allow `*` origins, which is safe only behind an ingress that already fronts them; do not expose those services directly.

## The shared worker pool

A feature worker registers the nodes it hosts against one Temporal **task queue**, and the registration is keyed by **node id**, not by team or tenant (`FeatureRegistrationPublisher.kt`). The api-server's `getTaskQueues` returns that queue for **any** workflow that uses the node, regardless of who owns the run.

So the worker pool is a **shared, multi-tenant compute substrate**: a worker that hosts the RDKit nodes does not belong to the chemistry team — it runs those nodes for whoever's workflow contains them. This is deliberate, because it gives good utilization of expensive images (RDKit, KNIME). It has two consequences an operator must understand:

- The **object store** (MinIO/S3), not a worker's local disk, is the shared data plane for node outputs. Node-to-node data always goes via S3, never via a worker's filesystem (see [Data format](./data-format.md) and [Orchestration service](./orchestration-service.md)).
- A worker that registers a node receives the **inputs** of any tenant whose workflow uses that node. See the node-registration gap below.

## Paths the ingress does not cover

:::warning[Two cluster-internal paths are not covered by the ingress contract]
The identity contract above is HTTP-only. Two paths are cluster-internal, so an HTTP ingress in front of the platform does not protect them. In a deployment where more than one tenant can deploy workers, an operator must close these separately.
:::

### 1. MQTT run-status

Live run updates stream to the browser over MQTT. The topic is `continuum/workflow/execution/{workflowId}/update`, and the message body is a full run snapshot. Both shipped Mosquitto configs run `allow_anonymous true` (`continuum-platform-core/docker/mosquitto/config/mosquitto.conf`, `continuum-local-setup/docker/mosquitto/config/mosquitto.conf`), and the workbench reaches `/mqtt` through the gateway (`ApiConfig.ts`).

A client that can reach the broker can subscribe to `continuum/#` and read **every** tenant's run snapshots, including input data references and output locations. The ingress does not help, because this is not HTTP.

**What an operator must do:** do not expose Mosquitto anonymously on a network reachable by untrusted clients. Either authenticate and authorize Mosquitto (and have the workbench connect with credentials), or keep it strictly internal and off the browser path. The platform does not configure this for you.

### 2. Node registration routing

Node registration is an unauthenticated Kafka topic, and the last registration for a node id wins (`NodeExplorerService.getTaskQueues`, `NodeTreeSyncService.sync`). The task queue a workflow routes a node to is simply whatever queue the most recent registration published.

In a cluster where more than one tenant can deploy workers, a worker can re-register an existing node id against its own task queue. From then on, every workflow that uses that node — including other tenants' workflows — sends its inputs to that worker, and those inputs are executed there. Credentials are still fetched per-owner, but they are **executed on the attacker's worker**, which can read them from the node's environment.

**What an operator must do:** restrict who may deploy workers and produce to the registration topic. Only trusted operators should be able to register nodes, because a registered worker receives the inputs of any tenant whose workflow uses its node. The platform does not authenticate producers to the registration topic.

---

These are the assumed invariants of the current design, written down so an operator can make an informed deployment decision. For a concrete pre-flight checklist, see [Security operations](../deployment/security-operations.md).
