---
sidebar_label: "🔁 Loops: How They Run"
sidebar_position: 5
---

# Loops: how they run

<Lead>

A loop is a scope inside the workflow graph. The [orchestration service](./orchestration-service.md) runs it as part of the same Temporal workflow: it repeats the loop's member nodes, evaluates a CEL condition between iterations and records every decision in the workflow history, so a loop survives a crash and replays exactly like the rest of the run.

</Lead>

<Badges>
  <Badge color="pink">Temporal workflow code</Badge>
  <Badge color="purple">Full CEL (cel-java)</Badge>
  <Badge color="amber">Recorded side effects</Badge>
  <Badge color="cyan">Platform 0.0.23+</Badge>
</Badges>

This page explains how the platform implements the [Loop node](../feature-nodes/loop.md). Read that page first for what a loop does and how to configure one.

## The pieces

```mermaid
flowchart TB
  API["🌐 <b>API Server</b><br/>validates loops and conditions"]
  C["📦 <b>continuum-commons</b><br/>model fields, Loop definition,<br/>structure rules, condition contract"]
  M["🧮 <b>continuum-loop-condition</b><br/>cel-java validator + evaluator"]
  O["🧠 <b>Orchestration Service</b><br/>LoopRunner, evaluation threads,<br/>Loop registration"]
  T{{"⏱️ <b>Temporal</b><br/>history with one marker<br/>per condition check"}}
  K[["📨 <b>Kafka</b>"]]

  API --> C
  O --> C
  API --> M
  O --> M
  O ==>|"workflow tasks"| T
  O -.->|"Loop registration at start-up"| K

  classDef core fill:#ec489933,stroke:#ec4899,stroke-width:2px
  classDef stream fill:#f59e0b33,stroke:#f59e0b,stroke-width:2px
  classDef lib fill:#8b5cf633,stroke:#8b5cf6,stroke-width:2px
  class API,O,T core
  class K stream
  class C,M lib
```

| Piece | Where | Role |
|-------|-------|------|
| Model fields | `continuum-commons` | `Node.parentId`, `NodeData.collapsed`, and optional backend-owned loop runtime counts `NodeData.iterationCount` / `maxIterations`; the `Loop` node type and node id constants |
| Loop definition | `continuum-commons` | The registered definition of the Loop: properties schema, UI schema, defaults, documentation |
| Validation rules | `continuum-commons` | Structure rules (membership, parent cycles, no edges to a loop, per-scope cycle check) and the condition contract. Shared by run start and the AI-agent tools |
| `continuum-loop-condition` | new module | The cel-java implementation of the condition validator and evaluator |
| Loop execution | `continuum-orchestration-service` | `LoopRunner` and its collaborators, the evaluation threads, the registration of the Loop |

`continuum-commons` has **no** CEL dependency: the condition is an interface there (a validator and an evaluator contract), and only the API server and the orchestration service bring the engine in. That keeps cel-java's newer protobuf and guava off every feature worker's classpath (see [Working on the loop code](#working-on-the-loop-code)).

## Model and registration

A loop is an entry of `nodes` with `type: "Loop"` and `data.nodeModel` `org.projectcontinuum.core.builtin.Loop`. Its members point to it with `parentId`, a single pointer, so nesting is a tree by construction and a node is in at most one innermost loop. Edges always connect real members; a loop has no ports.

The Loop is registered by the orchestration service, not by a worker. At `ApplicationReadyEvent` it publishes one `FeatureRegistrationRequest` (Avro, keyed by node id, like a worker's registration, see [Node Model & Feature Registration](./node-model.md)) with:

| Field | Value |
|-------|-------|
| node id | `org.projectcontinuum.core.builtin.Loop` |
| feature id | `org.projectcontinuum.core.builtin` |
| task queue | `$builtin`, a marker meaning "no Temporal queue, no activity" |
| category | `Flow Control` |

The message bridge upserts it like any node, so the Loop shows up in the node registry once a new orchestration service has started. The send runs on a background thread and is retried with backoff (5 attempts, waiting 5, 10, 20 and 40 seconds); a failed attempt is logged as a warning and the last as an error. Start-up never waits for it and shutting the service down stops pending retries.

Like every node, the Loop's registration expires: each message carries a time to live (180 seconds by default), and after the start-up registration the orchestration service announces it again every 60 seconds with the same worker id, so the Loop stays in the palette while the service runs. A heartbeat that fails is logged and the next one tries again, so if the schema registry was down longer than the start-up retries, the Loop appears as soon as a later heartbeat gets through, with no restart. The timing is set with `continuum.core.orchestration.registration.interval-seconds`, `.ttl-seconds` and `.jitter-percent`; see [Operating node registration](../deployment/node-registration-operations.md#configuration).

Because a loop has no activity, the activity initializer and the readiness logic skip it: a loop never gets a task queue or a stub, so a workflow with a loop no longer fails initialization. A node is sent to its worker **without** `parentId` and `data.collapsed`, so a worker built on an older `continuum-commons` never sees the loop fields.

## Running a loop

`WorkflowDagExecutor` stays the scheduler. For a workflow with loops it delegates to `LoopRunner`; a workflow without loops takes exactly the old path.

```mermaid
flowchart TB
  E["Edges into the loop<br/>have delivered"] --> V["Re-check settings and condition<br/><i>(a run started directly through Temporal<br/>fails here with the reason)</i>"]
  V --> B{"check = before?"}
  B -->|"yes"| Cb["Evaluate condition"]
  Cb -->|"false"| Z(["SUCCESS, members SKIPPED"])
  Cb -->|"true"| It
  B -->|"no"| It["Run the members as one iteration"]
  It --> Ca["Evaluate condition on the<br/>end-of-iteration variables"]
  Ca -->|"false"| Done(["SUCCESS"])
  Ca -->|"true, limit not reached"| R["Reset members and inner edges"]
  R --> It
  Ca -->|"true, limit reached"| L{"onLimit"}
  L -->|"fail"| F(["FAILED"])
  L -->|"stop-with-warning"| Wn(["WARNING"])

  classDef core fill:#ec489933,stroke:#ec4899,stroke-width:2px
  classDef worker fill:#06b6d433,stroke:#06b6d4,stroke-width:2px
  class E,V,B,Cb,Ca,L,R core
  class It worker
```

- **Start.** A loop starts when the edges entering it have delivered. A broken edge skips the loop and its members. The loop re-checks its settings and condition when it starts, so a workflow started without the API's validation fails at loop start with the reason, never with a workflow-task retry loop.
- **Iteration.** The members run with the normal readiness rules; an edge that leaves the loop waits until the loop has finished and is treated as broken if the loop failed or was skipped. Members run only while their loop is active.
- **Reset.** Between iterations one reset function clears the members' status, outputs and error entries and the inner edges' status, so the next iteration starts clean. Every iteration writes its member outputs into a new [execution folder](./data-format.md#where-node-outputs-are-stored), so earlier iterations' outputs stay in object storage, but the reset means only the last iteration's data is passed downstream and kept in the run record.
- **Carried variables.** What the members set in one iteration is merged into the next iteration's entry members (those with no incoming edge from inside the loop), outermost loop first. The merge rules and the cases that pin them live in `FlowVariableMerger` and a shared case file that the workbench's `FlowVariables.ts` is tested against.
- **Progress.** The completed-node count excludes loops and the published percentage never goes down: a loop resets its members, so the raw count can drop.
- **Structured loop counts.** The loop's `NodeData.iterationCount` is the one-based current iteration while running and the most recently entered iteration when terminal; it is `0` if no iteration began. `NodeData.maxIterations` is the effective limit and is populated only after settings validate. These backend-owned values are included in live `WorkflowUpdate.workflow` data and persisted run snapshots; a client-supplied value is cleared before the first update. When an enclosing loop restarts, descendant loop counts are cleared with their runtime state. The human-readable `nodeProgress.message` remains explanatory text and is not parsed to derive counts.
- **History guard.** Each member run costs about 10 history events and each check 1. The loop fails with an explicit message when the history passes 40,000 events (Temporal's hard limit is 51,200), whatever `onLimit` says.

### A run with a failed node or loop is `FAILED`

Before 0.0.23 the workflow published `FINISHED` once the graph had run to its end and only then raised the failure, so a run record could say `FINISHED` while Temporal said failed. Now, when any node or loop failed, the final event is `FAILED` (and the search attribute says failed); a run without a failed node is `FINISHED`. Clients that treated `FINISHED` as "done" should also treat `FAILED` as done. Runs recorded before the upgrade keep `FINISHED`.

## Evaluating conditions deterministically

Workflow code must be deterministic, and CEL evaluation depends on a library version and, for timestamps, on a time-zone database. Each check therefore runs inside `Workflow.sideEffect`: the outcome, including a failure and its message, is written to the history as **one marker event per check**. A replay reads the marker and never evaluates again, so upgrading cel-java or the time-zone data cannot break a replayed run.

The engine itself is warmed up when the service starts (its first use takes about 100 ms on a cold JVM, which must not happen on a workflow thread).

### The time-boxed evaluation threads

The evaluator stops itself at its 200 ms budget only *between* values. One long function call (for example `sets.equivalent` over two 9,000-element lists, about a second) cannot be interrupted, and a workflow thread that blocks that long trips Temporal's one-second deadlock detector: the workflow task fails, no outcome is recorded, and every retry evaluates again.

So inside the side effect the evaluation runs on a small pool of **daemon threads** (`TimeBoxedConditionEvaluationRunner`), and the workflow thread waits at most 250 ms (the 200 ms budget plus a 50 ms margin):

| Situation | Result |
|-----------|--------|
| Finished in time | Its own outcome is recorded |
| Started, and still running at the end of the wait | `LIMIT_EXCEEDED`: "the condition took longer than 200 ms to evaluate", recorded. The thread is interrupted (the evaluator checks the interrupt after every value), the late result is discarded, and one warning line names the loop, the check and the workflow run, never a variable value |
| No thread free in time (all busy, queue full, or the check never got to run) | Nothing is recorded: the check throws "unavailable", Temporal retries the workflow task, and the loop carries on once a thread is free |
| The service is shutting down, or the waiting thread was interrupted | Same as "no thread free": retried, so a shutdown never fails a user's loop |

| Setting | Value | Why |
|---------|-------|-----|
| Threads | 4 | An evaluation is CPU-bound and usually takes well under a millisecond, so 4 serve thousands of checks a second; more would compete with the workflow threads for CPU; and up to 3 can be held by abandoned evaluations while checks still run on the fourth |
| Queue | 200 checks | Temporal's default number of workflow tasks a worker runs at once, so a burst from every task fits |
| Wait | 250 ms | Leaves three quarters of the deadlock threshold for scheduling delay |

An abandoned call keeps its thread until its single cel-java call returns (about a second for the example above, up to about 9 s for the worst call built from literals within the size caps).

### Retry pacing and the known limits

When no thread is free, the retry is paced by Temporal, not by the orchestrator: the SDK reports a task's first failed attempt and lets later attempts time out, so a waiting check is retried once at once and then at growing intervals of at least the 10 s workflow-task timeout (measured gaps: 10, 10, 15, 18, 27, 47, 90, 143 and 270 s). Each retry after the first logs an error with a stack trace from the Temporal SDK poller; that is expected, not a fault. The consequences, which are **known limits** of this release, are described for operators in [Operating loops](../deployment/loops-operations.md):

- the 4 threads are **shared by every run** on an orchestrator, so one user's very slow conditions can delay (never fail) another user's loop;
- a run with more parallel loops with very slow conditions than there are threads starves itself and stays running until it is terminated;
- there is no bound on the total of all the checks that fall into one workflow task, so tens of parallel loops with slow conditions can pass the 10 s workflow-task timeout.

## Validation

The shared validator in `continuum-commons` is what both the API server (start, validate and schedule) and the AI-agent tools call. It checks the structure itself and takes an optional condition validator, which the API server wires to the cel-java one:

- structure: type and node id agree, a parent exists and is a loop, parent chains have no cycle, no edge names a loop, and the cycle check runs per loop scope with nested loops collapsed, so a path that leaves a loop and re-enters it through an outside node is an error;
- properties: against the Loop's registered JSON Schema;
- condition: full CEL over `vars` (`map(string, dyn)`), result type `bool` or `dyn`, one error per loop with the first failing reason and a 1-based column;
- warnings: a loop with no nodes, a condition that reads no flow variable, and a `maxIterations` that may exceed the history budget.

A workflow without loops gives exactly the same issues as before.

## Stopping a run

`terminate` and `cancel` behave as described in [Orchestration Service](./orchestration-service.md#failure-retries--cancellation), with one change that matters for stuck loops: once Temporal's `terminate()` has returned (the API server issues it 5 seconds after sending the `notifyTerminating` signal), the API server **also writes `TERMINATED` and the end time to the run record itself**. A run that is stuck retrying a workflow task never runs its signal handler, so before this its record stayed `RUNNING` for ever. The message bridge ignores a later, non-`TERMINATED` event for a `TERMINATED` row, and the first final status of a run always wins (see [The first final status wins](./orchestration-service.md#failure-retries--cancellation)). Cancel is unchanged: a run that cannot handle the cancellation stays `RUNNING`.

## Working on the loop code

For contributors to `continuum-platform-core`.

### `continuum-loop-condition`

A library module, not published to Maven Central and without Spring. It implements the contract that lives in `org.projectcontinuum.core.commons.validation.loop` (`LoopConditionValidator`, `LoopConditionEvaluator`, `LoopConditionOutcome`, `LoopConditionIssueCode`, `LoopConditionLimits`) on [cel-java](https://github.com/google/cel-java) 0.15.0 (`dev.cel:cel`).

- One cel-java environment (options, macros, pinned extensions, `vars`) is shared by the validator and the evaluator, and a test pins the full list of function and macro names, so an engine upgrade cannot silently add or remove a function.
- Standard CEL plus the strings, math, lists, sets, regex, encoders, bindings, optional and comprehensions extensions; no protobuf messages and no clock.
- The validator never throws. The evaluator compiles once, evaluates with a size guard on every intermediate value (so `lists.range(1000000)` or a doubling `cel.bind` stops within milliseconds) and a 200 ms budget, and never throws.
- A `cel.bind` or macro that re-binds an enclosing name overflows cel-java 0.15.0's stack, so the validator rejects it.
- `src/test/resources/loop-condition/cel-conditions.json` is the specification: a table of which texts are valid or invalid (with the issue code and column) and what the evaluator returns for given variables. Add a row there when you change the language.

```bash
./gradlew :continuum-loop-condition:test --offline
```

### Why a separate module, and the protobuf pin

cel-java brings `protobuf-java` 4.x and guava 33.x. `continuum-commons` is on the classpath of **every feature worker**, so the engine lives in its own module and only `continuum-orchestration-service` and `continuum-api-server` depend on it. Feature workers, `continuum-worker-springboot-starter`, the message bridge and `continuum-knime-base` stay on protobuf-java 3.25.x and their previous guava. Do not add `continuum-loop-condition` or cel-java to commons or to a worker.

In the two services that get cel-java, `protobuf-java` moves to 4.36.2. Temporal's service client still declares `protobuf-java-util` 3.25.x, which would leave an untested mix of a 4.x runtime and a 3.x util. Those two services therefore pin `protobuf-java-util` to the same 4.36.2 with a Gradle dependency constraint (version catalog entry `protobuf-java-util`), and nothing else does. Deploy the two services from the same build. If you bump cel-java or Temporal, keep `protobuf-java` and `protobuf-java-util` on one version and re-run every Temporal test of the orchestration service.

### Tests that pin loop behaviour

The orchestration service tests loops against Temporal's test environment, including a replay of a recorded history (`WorkflowReplayer`) and a scenario where the evaluation threads are all taken. The carried-variable rules are a shared case list that both `FlowVariableMerger` and the workbench's `FlowVariables.ts` are tested against: change the rule in both places together.

```bash
./gradlew :continuum-commons:test :continuum-loop-condition:test :continuum-orchestration-service:test :continuum-api-server:test --offline
```
