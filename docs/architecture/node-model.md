---
sidebar_label: "🧩 Node Model & Registration"
sidebar_position: 3
---

# Node Model & Feature Registration

Every workflow node is defined inside a **feature worker** — an independent service (e.g. `continuum-feature-base`, `continuum-feature-ai`, `continuum-feature-cheminformatics`, or your own) built with the `continuum-worker-springboot-starter`. Workers register their nodes centrally so the orchestration service knows which worker to dispatch each node to.

## Defining a node

Every node:

<Steps>

1. Is annotated `@ContinuumNode` (not just `@Component`) — enforced at build time by a Gradle validation task and at startup by the node activity handler.
2. Extends `ProcessNodeModel` (data nodes) or `TriggerNodeModel` (source nodes).
3. Overrides `inputPorts`, `outputPorts`, and `metadata` (as `ContinuumWorkflowModel.NodeData`).
4. Implements `execute()` — the simple overload for most nodes, or the `ExecutionContext` overload for nodes that need credentials.

</Steps>

```kotlin title="MyNodeModel.kt"
@ContinuumNode
class MyNodeModel : ProcessNodeModel() {
    override val inputPorts = mapOf("input" to ContinuumWorkflowModel.NodePort(...))
    override val outputPorts = mapOf("output" to ContinuumWorkflowModel.NodePort(...))
    override val metadata = ContinuumWorkflowModel.NodeData(...)

    override fun execute(
        properties: Map<String, Any>?,
        inputs: Map<String, NodeInputReader>,
        nodeOutputWriter: NodeOutputWriter,
        nodeProgressCallback: NodeProgressCallback,
        executionContext: ExecutionContext   // only needed for credential access
    ) { /* ... */ }
}
```

Node documentation is auto-loaded from `resources/<package>/<ClassName>.doc.md` on startup.

## How a node ends up in the registry

Each worker announces its nodes to Kafka when it starts and then **again every interval (60 seconds by default)**, so the platform can build a central registry of "which node lives on which worker" and know which workers are still alive:

```mermaid
flowchart LR
  W[/"🧩 <b>Worker</b><br/>finds every @ContinuumNode<br/>bean via Spring<br/>announces all nodes every 60 s"/]
  K[["📨 <b>Kafka topic</b><br/>FeatureRegistration<br/><i>Avro binary, ttlSeconds</i>"]]
  B["🔁 <b>Message Bridge</b><br/>expires_at = record time + ttl<br/>upserts one row per placement"]
  DB[("🐘 <b>PostgreSQL</b><br/>node_tree_entries<br/>nodeId + taskQueue + expires_at")]
  UI(["🖥️ <b>Workbench palette</b><br/>lists live nodes only"])

  W ==>|"publish, every interval"| K ==> B ==>|"upsert"| DB -.->|"served via API"| UI

  classDef ui fill:#8b5cf633,stroke:#8b5cf6,stroke-width:2px
  classDef core fill:#ec489933,stroke:#ec4899,stroke-width:2px
  classDef stream fill:#f59e0b33,stroke:#f59e0b,stroke-width:2px
  classDef worker fill:#06b6d433,stroke:#06b6d4,stroke-width:2px
  classDef store fill:#10b98133,stroke:#10b981,stroke-width:2px
  classDef hero fill:#06b6d433,stroke:#06b6d4,stroke-width:4px,stroke-dasharray:6 3
  class W worker
  class K stream
  class B core
  class DB store
  class UI ui
```

<Steps>

1. On `ApplicationReadyEvent`, the worker reads the registration data of every `ContinuumNodeModel` bean it has, once, and starts a heartbeat on a daemon thread.
2. In every round (the first one runs at once, later ones after the interval) it builds one `FeatureRegistrationRequest` per node — containing `nodeId` (fully-qualified class name), `workerId`, `featureId`, `taskQueue`, a JSON `nodeManifest` (ports, schemas, title, icon), the node's documentation markdown, the categories and a `ttlSeconds` — and publishes it to Kafka (Avro, keyed by `nodeId`).
3. `continuum-message-bridge` consumes the message, works out when the registration expires and performs an atomic upsert into the `node_tree_entries` table, which holds the palette as a tree of categories and node placements.
4. The API server lists a node in the palette and in search only while its `expires_at` is in the future. Lookups by exact node id ignore expiry: the orchestration service's `InitializeActivity` later queries this registry (via the API server) to resolve which task queue should run each node in a workflow, and that keeps working for a node whose worker is briefly away.

</Steps>

`featureId` is derived by stripping the trailing `.node` package segment from the class name, e.g. `org.projectcontinuum.feature.analytics.node.CreateTableNodeModel` → `org.projectcontinuum.feature.analytics`.

`nodeManifest` is kept as an opaque JSON string (not typed Avro fields) so the schema stays forward-compatible as `NodeData` evolves. Registration is one message per node, enabling clean idempotent upserts, and `extensions` (a `map<string>`) is reserved for future fields without breaking schema compatibility.

### Registrations expire

A registration is a lease, not a record: it says "this node is available, for the next `ttlSeconds`". Announcing again renews it; when the announcements stop, the node drops out of the palette by itself and nothing is deleted.

| Part | What it does |
|------|--------------|
| `ttlSeconds` in the Avro message | Optional field of type `union { null, int }`, default `null`. A **duration** in whole seconds counted from when the message was produced, never a point in time. Old and new messages still decode in both directions, so old and new workers and bridges can run together. |
| Heartbeat in the worker starter | Re-sends every node each interval (default 60 s, with up to 10 % jitter that only shortens the wait). The time to live (default 180 s) must be greater than the interval; keep it at three intervals or more so one lost announcement does not hide a node. Every round reuses the same `workerId`; a failing node or round does not stop the others or the next round. |
| Expiry in the bridge | `expires_at = min(Kafka record timestamp, now) + clamp(ttlSeconds)`. The time to live is clamped into 30 to 3600 s (a clamped message is logged, not rejected). A record time in the future counts as now, so a producer clock that runs ahead cannot extend a registration. A message whose expiry is already in the past on arrival (a replayed backlog) is skipped. |
| `node_tree_entries.expires_at` | Nullable `TIMESTAMPTZ`, overwritten by every upsert, so the latest message decides. All placements of one node (it can sit under several category paths) get the same value. `NULL` means the producer reported no time to live. |
| Listing in the API server | A node is listed when `type = 'CONTINUUM_NODE' AND expires_at IS NOT NULL AND expires_at > now()` (database clock); a category only while a listed node sits below it, at any depth. Palette children, search and the MCP list and search tools use this rule; exact-id lookups do not. |

A worker built on an older starter announces once and without `ttlSeconds`. The bridge stores it with `expires_at = NULL`, so lookups by id work, but it is never listed. For the operator's view of this (upgrade order, settings, clocks, troubleshooting) see [Operating node registration](../deployment/node-registration-operations.md).

:::note[For node authors]
You do nothing: the heartbeat belongs to the worker starter, not to your node. The only requirement is that your worker uses a `continuum-worker-springboot-starter` of 0.0.23 or later; a node on an older starter is announced once and then hidden from the palette.
:::

## Built-in nodes

Not every node lives in a feature worker. The **Loop** is *built in*: the [orchestration service](./orchestration-service.md) runs it itself, so it has no worker and no activity. It still has to appear in the palette and the node search, so the orchestration service publishes one registration for it in the same format as a worker does, at start-up and then every interval like a worker's nodes (node id `org.projectcontinuum.core.builtin.Loop`, category `Flow Control`, its documentation and a manifest with its settings schemas). Its task queue is the marker `$builtin`, which means "runs inside the orchestrator": the orchestrator never looks it up and never dispatches an activity for it. The start-up send is retried in the background for about two minutes, and the regular announcement keeps the Loop listed while the service runs. See [Loops: how they run](./loops.md#model-and-registration).

Node keys and port ids that start with `$` are reserved for system keys such as `$error` and `$variable`, and `$builtin` is a task-queue marker, not a queue name. The `$variable` key carries [flow variables](./flow-variables.md).

## Credentials

Nodes that need external secrets (API keys, DB passwords) don't receive them automatically:

- The node's `propertiesUISchema` declares a control with `options.format = "credential"` purely so `continuum-workbench` renders a credential picker in its config dialog — the backend doesn't read this schema.
- Inside `execute()`, the node reads its own `properties` to find the configured credential name, then calls `executionContext.getCredential<T>(name)`. This fetches the credential on demand from `continuum-credentials-server` (`GET /api/v1/credentials/{name}`) and deserializes it into `T`, throwing if not found.

:::info[Credentials are never stored in the workflow]
Credentials are fetched lazily, per execution — never bundled into the workflow definition or passed through Kafka.
:::
