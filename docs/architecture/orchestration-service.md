---
sidebar_label: "🧠 Orchestration Service"
sidebar_position: 2
---

# Orchestration Service

<Lead>

`continuum-orchestration-service` is the interpreter at the heart of the platform. It takes the graph you drew on the canvas — plain JSON nodes and edges — and executes it as a real, durable Temporal workflow: deciding what runs when, routing each node to the right worker, wiring outputs to inputs, and reporting every state change back to the browser.

</Lead>

<Badges>
  <Badge color="pink">Temporal workflow worker</Badge>
  <Badge color="purple">DAG interpreter</Badge>
  <Badge color="amber">Kafka status publisher</Badge>
</Badges>

It is a standalone Spring Boot service (image `projectcontinuum/continuum-orchestration-service`) that registers three things with Temporal:

| Component | Task queue | Role |
|-----------|------------|------|
| `ContinuumWorkflow` | `WORKFLOW_TASK_QUEUE` | The workflow implementation — interprets the graph and drives the execution loop |
| `IPartialWorkflow` (`PartialWorkflow` implementation) | `WORKFLOW_TASK_QUEUE` | Partial runs: the same execution loop, limited to a target node and the ancestors it needs |
| `InitializeActivity` | `ACTIVITY_TASK_QUEUE_INITIALIZE` | Resolves which worker task queue runs each node type, via the API server's node registry |

:::info[It never runs node logic]
The orchestration service only *schedules* nodes. Every node's `execute()` runs inside a feature worker, as a Temporal activity. The orchestrator handles control flow and passes data *references* between nodes; the Parquet data itself goes straight between workers and MinIO.
:::

## Where it sits

```mermaid
flowchart TB
  API["🌐 <b>API Server</b>"]
  T{{"⏱️ <b>Temporal</b>"}}
  O["🧠 <b>Orchestration Service</b><br/>ContinuumWorkflow<br/>InitializeActivity"]
  W["🧩 <b>Feature Workers</b><br/>ContinuumNodeActivity"]
  K[["📨 <b>Kafka</b>"]]

  API ==>|"start / cancel / terminate"| T
  T <==>|"workflow tasks"| O
  O -->|"resolve node → task queue<br/>(REST)"| API
  T <==>|"node activities"| W
  W -.->|"progress signals"| T
  O -.->|"WorkflowUpdateEvent"| K

  classDef ui fill:#8b5cf633,stroke:#8b5cf6,stroke-width:2px
  classDef core fill:#ec489933,stroke:#ec4899,stroke-width:2px
  classDef stream fill:#f59e0b33,stroke:#f59e0b,stroke-width:2px
  classDef worker fill:#06b6d433,stroke:#06b6d4,stroke-width:2px
  classDef store fill:#10b98133,stroke:#10b981,stroke-width:2px
  classDef orch fill:#ec489955,stroke:#ec4899,stroke-width:4px
  class API,T core
  class O orch
  class W worker
  class K stream
```

The API server, workers and orchestrator never call each other to execute nodes. They all communicate through Temporal, which is why a crashed worker or orchestrator pod loses no progress.

## From graph to Temporal workflow

When the API server starts a `ContinuumWorkflow` with the workflow model (`ContinuumWorkflowModel`: format `version`, name, nodes, edges, node properties; the API server has already checked that the [version](./api-request-rules.md#workflow-format-version) is supported), the orchestrator interprets it in four phases.

```mermaid
flowchart TB
  S(["▶ start(workflowModel)"]) --> I["🔎 <b>Initialize</b><br/>resolve task queues,<br/>build one activity stub per node"]
  I --> R{"Any nodes ready?<br/><i>all parents produced output<br/>on every connected port</i>"}
  R -->|"yes"| D["🚀 <b>Dispatch</b><br/>mark BUSY, gather inputs,<br/>Async.function { run() }"]
  D --> Wt["⏳ <b>Wait</b><br/>Promise.anyOf(pending)"]
  R -->|"no, but nodes pending"| Wt
  Wt --> C["✅ / ❌ <b>Record</b><br/>store outputs or $error,<br/>publish status"]
  C --> R
  R -->|"nothing ready,<br/>nothing pending"| F(["🏁 FINISHED / FAILED"])

  classDef core fill:#ec489933,stroke:#ec4899,stroke-width:2px
  classDef worker fill:#06b6d433,stroke:#06b6d4,stroke-width:2px
  classDef stream fill:#f59e0b33,stroke:#f59e0b,stroke-width:2px
  class S,F core
  class I,R,C core
  class D,Wt worker
```

<Steps>

1. **Initialize.** `WorkflowActivityInitializer` collects the unique node types (the `NodeData.id` class names) and calls `InitializeActivity.getNodeTaskQueue()`. That activity calls `POST /api/v1/node-explorer/nodes/task-queues` on the API server. If any node type has no registered worker yet, the activity fails and Temporal retries it, so a workflow can be started before its workers come up. The orchestrator then builds a separate `IContinuumNodeActivity` stub for **each node instance**, routed to that node's task queue and carrying its own retry policy.
2. **Find ready nodes.** A node is ready when every parent has completed and produced output on every port this node is connected to, all of its input ports are wired, and it hasn't run or started yet. A node with an unconnected input port is marked `SKIPPED`.
3. **Dispatch in parallel.** For each ready node, the orchestrator maps each incoming edge's `sourceHandle` output to the node's `targetHandle` input, marks the node `BUSY` (animating its incoming edges on the canvas), and starts `IContinuumNodeActivity.run(node, inputs)` with `Async.function {}`. Independent branches of the DAG run concurrently.
4. **Wait and record.** `Promise.anyOf()` waits for whichever pending node finishes first. If the outputs contain the `$error` system port, the node is marked `FAILED` and recorded in the error map. Otherwise it is marked `SUCCESS` and its outputs become available to downstream nodes. The loop goes back to step 2 until no nodes are ready and none are pending.

</Steps>

:::tip[Data passes by reference]
A node's output `PortData` carries a remote reference to its Parquet file in MinIO, not the rows themselves. The orchestrator passes that reference to downstream nodes as their input, so Temporal history stays small no matter how much data a node produces. See [Data Format](./data-format.md).
:::

## Failure, retries & cancellation

| Situation | What the orchestrator does |
|-----------|----------------------------|
| A node activity throws, times out, or exhausts its retries | Converts the `ActivityFailure` into a `$error` output for that node only. Independent branches keep running; descendants of the failed node simply never become ready. |
| One or more nodes failed by the end | Publishes `FAILED` and ends the workflow with a non-retryable `ApplicationFailure` (`WorkflowExecutionFailed`) carrying `nodeErrors` and the successful `nodeToOutputsMap`. |
| User cancels | The API server first sends the `notifyCancelling` signal, which pins the status to `CANCELLED`, then issues Temporal `cancel()`. Nodes that are still `BUSY` are marked `CANCELLED` and a final event is published. |
| User terminates | The API server sends the `notifyTerminating` signal, which pins the status to `TERMINATED` and updates the search attribute, then issues Temporal `terminate()` 5 seconds later. Workflow code can't run after a terminate, so the signal is the orchestrator's last chance to report. Since 0.0.23, once `terminate()` has returned the API server also writes `TERMINATED` to the run record itself, so a run that was stuck and never handled the signal no longer stays `RUNNING`. It does so only while the record is not final yet (see below). |

Default activity options per node stub:

- `startToCloseTimeout`: **60 days** (long-running nodes are expected)
- `heartbeatTimeout`: **5 minutes** (workers heartbeat in the background, every 60 s by default)
- Retry: exponential backoff (coefficient 2.0, max interval 100 s), up to **500 attempts**

A node can override any of these retry fields through `NodeData.retryOptions` (`initialIntervalSeconds`, `backoffCoefficient`, `maximumIntervalSeconds`, `maximumAttempts`, `doNotRetry`). Fields it doesn't set fall back to the defaults.

:::info[The first final status wins]
`FINISHED`, `FAILED`, `CANCELLED` and `TERMINATED` are final. Once a run record has one of them, it is never reopened: the message bridge ignores a later event with a non-final or a different final status, and the API server's own `TERMINATED` write leaves a final record unchanged. Only an event with the same final status is still applied, so the run's own last event can refresh its outputs and snapshot.

- A run that is **cancelled and then terminated stays `CANCELLED`** in its record (Temporal shows it as terminated), because the cancel already recorded a final status.
- A run that ends on its own during the 5 seconds before the terminate keeps the status it ended with.
- An operator-side **Temporal reset** of a finished run does not reopen it: the reset execution runs under the same workflow id and stores its outputs in new execution folders next to the earlier ones, but the record keeps its first final status. Reset is not offered through the API.

Events of one run reach the bridge in order (they are keyed by the workflow id), so the only conflicting writer is the API server's terminate write. A final-status guard covers it without any per-execution id.
:::

:::info[Failed runs are `FAILED`]
When any node (or [loop](../feature-nodes/loop.md)) fails, the run's final status is `FAILED`, in the run record and in the MQTT events as well as in Temporal. A run in which no node failed is `FINISHED`. Runs recorded before 0.0.23 that had a failed node keep `FINISHED`.
:::

## Loops

A graph can contain **loops**: boxes that repeat their member nodes while a CEL condition over flow variables holds. A loop has no worker and no activity; the orchestrator runs it inside the same workflow, between the "find ready nodes" and "record" steps above: it resets the members between iterations, evaluates the condition, and releases the edges that leave the loop only when it has finished. Progress counts only real nodes. See [Loops: how they run](./loops.md) for the design and [Loop](../feature-nodes/loop.md) for the user guide.

## Partial runs

Besides `IContinuumWorkflow`, the worker registers `IPartialWorkflow` (implemented by the `PartialWorkflow` class), which runs only a target node and the ancestors it needs. Nodes that are not part of such a run get the status `NOT_REQUESTED`: they are never scheduled and count as done in the progress. Both interfaces share one run lifecycle. Reused outputs keep references to the run that produced them; the API can follow those references through the partial-run id when the caller owns both runs, or you can read them directly with the producer's id. See [Partial runs](./partial-runs.md) and [Reading the outputs of a partial run](./partial-runs.md#reading-the-outputs-of-a-partial-run).

## Checking a node against the registry

Two read-only API server endpoints let a client (the workflow editor uses both) compare a workflow with the node registry. Neither is user-scoped and neither changes anything.

| Endpoint | Purpose |
|----------|---------|
| `GET /api/v1/node-explorer/nodes/{nodeId}` | Returns the complete registered definition of one node by its exact id: property defaults, JSON Schema, UI schema, ports and display metadata. It does not depend on whether the node is currently live, so a node whose worker is restarting can still be read. `404` when no definition is registered for that id. |
| `POST /api/v1/node-explorer/nodes/availability` | Reports, for many node ids in one call, whether each node is currently live. |

The availability request is an object with a `nodeIds` array. It takes at most 500 ids, each non-blank and at most 500 characters; duplicates are answered once. Anything else is a `400`.

```json
{ "nodeIds": ["org.example.TextNormalizerNodeModel", "org.example.StoppedWorkerNodeModel"] }
```

```json
{
  "nodes": [
    { "nodeId": "org.example.TextNormalizerNodeModel", "status": "LIVE" },
    { "nodeId": "org.example.StoppedWorkerNodeModel", "status": "EXPIRED" }
  ]
}
```

| `status` | Meaning |
|----------|---------|
| `LIVE` | Registered, and its worker announced it recently enough that the node palette lists it. |
| `EXPIRED` | Registered, but the worker has not announced it within its time to live (the worker stopped or is restarting). |
| `UNKNOWN` | No registration exists for this id. |

The answer is not cached, so a node that registers again is `LIVE` on the next call.

This matters for runs because the [initialize step](#from-graph-to-temporal-workflow) looks up the task queue of every node type in the registry. A node type that is not registered at all keeps that activity retrying (up to 500 attempts), so such a run is accepted and then hangs instead of failing. The workflow editor therefore refuses to start those runs; see [Not-live nodes in the editor](../getting-started/run-part-of-a-workflow.md#nodes-that-are-not-live).

## Live status

The orchestrator is the **only** source of execution status events. Whenever a node starts, completes or reports progress, it publishes a `WorkflowUpdateEvent` to the Kafka topic `continuum-core-event-WorkflowExecutionSnapshot`, keyed by workflow ID. The event contains the full workflow model (node statuses, animated edges), every node's outputs and errors, overall progress (completed nodes ÷ total nodes), owner, and schedule ID. It carries no Temporal run id; the workflow ID identifies the run, and the bridge ignores fields it does not know, so an event from an older orchestration service that still sends `runId` is stored normally. `continuum-message-bridge` consumes this topic, forwards each event to MQTT for the browser, and syncs it to the database.

Workers report fine-grained progress by sending the `updateNodeProgressSignal` signal to the running workflow. The orchestrator stores the progress on the node and publishes a fresh event.

The orchestrator also maintains two Temporal search attributes on every run, which the API server uses to list and filter executions:

- `Continuum:ExecutionStatus` (Int) — started / completed / failed / cancelled / terminated
- `Continuum:WorkflowFileName` (Keyword) — the workflow file the run came from

The `temporal-search-attributes-init` service in the local compose stack creates both attributes before the orchestrator starts.

## Determinism rules

`ContinuumWorkflow` is Temporal workflow code, so after a crash it is **replayed** from history, not re-run from scratch. That rules out:

- I/O, `Date.now()`, random values or static loggers in workflow code. Use `Workflow.getLogger()`, and put side effects in activities (as `InitializeActivity` does for the REST call).
- Publishing duplicate events during replay. The status reporter checks `WorkflowUnsafe.isReplaying()` and only publishes during live execution.
- Anything that can change between a run and its replay. A loop's condition check runs inside `Workflow.sideEffect`, so its outcome is recorded once in the history and a replay never evaluates it again. See [Loops: how they run](./loops.md#evaluating-conditions-deterministically).

## Configuration

| Property / env var | Default | Purpose |
|--------------------|---------|---------|
| `TEMPORAL_SERVER_ADDRESS` | `localhost:7233` | Temporal frontend |
| `TEMPORAL_NAMESPACE` | `default` | Temporal namespace |
| `CONTINUUM_API_SERVER_BASE_URL` (`continuum.core.orchestration.api-server-base-url`) | `http://localhost:8081` | API server used to resolve node task queues |
| `CONTINUUM_KAFKA_MAIN_BROKER_LIST` | `localhost:39092,…` | Kafka brokers for status events |
| `CONTINUUM_KAFKA_MAIN_SCHEMA_REGISTRY` | `http://localhost:38080` | Schema Registry. From 0.0.23 also needed to publish the built-in Loop's registration (Avro) at start-up |
| `continuum.core.orchestration.registration.interval-seconds` | `60` | How often the built-in Loop is announced again (greater than 0) |
| `continuum.core.orchestration.registration.ttl-seconds` | `180` | How long each announcement keeps the Loop listed in the palette; must be greater than the interval |
| `continuum.core.orchestration.registration.jitter-percent` | `10` | 0 to 50; shortens each wait by a random share of the interval |
