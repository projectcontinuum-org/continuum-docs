---
sidebar_label: "🔁 Operating Loops"
sidebar_position: 2
---

# Operating loops

<Lead>

What to know when you run a platform that has [loops](../feature-nodes/loop.md): the order to deploy in, what changed for clients and dashboards, the shared evaluation threads, and the known limits with how to recognise and recover from each.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="amber">Known limits</Badge>
</Badges>

## Upgrade

- **Deploy the orchestration service, the API server and the message bridge of the same release together,** then deploy a workbench build with Loop support for authoring workflows and viewing their runs (see [using Loops](../feature-nodes/loop.md#build-a-loop-in-the-workbench)). An older orchestration service does not run loops: it runs the nodes inside a loop once, like ordinary nodes.
- **Feature workers need nothing for loops.** The orchestrator strips the loop fields before it dispatches a node. They do still need to be on 0.0.23 for the other reasons in the [Helm charts upgrade notes](./helm-charts.md).
- **The orchestration service now needs the schema registry.** At start-up it publishes the built-in Loop's registration on the `continuum-core-event-FeatureRegistration` topic (Avro), like a worker does, so it needs `CONTINUUM_KAFKA_MAIN_SCHEMA_REGISTRY`. The Loop appears in the palette, the node search and the node tree (under *Flow Control*) only after the new orchestration service has started once. A failed start-up registration is retried for about two minutes (5 attempts, 5 to 40 seconds apart) and never stops the service. The orchestration service also announces the Loop again every 60 seconds (each announcement valid for 180 seconds), so if the schema registry was down longer than the retries, the Loop appears at the first announcement that gets through; no restart is needed. See [Operating node registration](./node-registration-operations.md).
- **Every image now runs protobuf 4.36.2.** All services, the message bridge and all feature workers run `protobuf-java` and `protobuf-java-util` 4.36.2 (workers were on 3.25.x before), and guava moves to 33.x with it. The API server and the orchestration service additionally run guava 33.7.2 because they bring the CEL engine. There is no data migration and no configuration change; run the same 0.0.23 build on every service and worker.
- **Failed runs are `FAILED` in the run record.** `GET /api/v1/workflow-runs/{id}`, the run list, its `status==` filter and the MQTT run events now say `FAILED` for a run in which a node or loop failed. Before, such a run was stored `FINISHED`. Successful runs are still `FINISHED` and the values are unchanged. A client or dashboard that treats `FINISHED` as "done" and reads node statuses to find failures should now treat `FAILED` as done as well (the workbench already does). Runs recorded before the upgrade keep `FINISHED`.
- **A terminated run is always recorded `TERMINATED`.** `POST /api/v1/workflow/{id}/terminate` used to leave a stuck run's record `RUNNING` for ever. Now, about 5 seconds after the request (once Temporal has terminated the run), the API server writes `TERMINATED` and the end time itself, unless the record already has a final status: the first final status wins, so a run that was cancelled and then terminated stays `CANCELLED`. Another tenant's terminate is still a 404 and touches nothing.
- **The workflow JSON has two optional new fields** (`parentId` on a node, `collapsed` in its `data`) and a new node type `Loop`. Both fields are omitted when unset, so workflows without loops are unchanged, and the OpenAPI spec documents them. Anything that deserializes workflow models strictly must accept them; node and `data` objects now ignore unknown properties.

## Capacity: the 4 evaluation threads

Every loop condition is evaluated on **4 daemon threads** (named `loop-condition-evaluation-<n>`) that belong to the orchestration service and are shared by every run on it. The number is fixed in this release; it is not a setting. On start-up the orchestration service logs `Loop condition evaluator installed and warmed up in … ms, with 4 evaluation threads`.

A normal condition (comparing a few flow variables) takes well under a millisecond, so 4 threads serve thousands of checks a second. Each check waits at most about 250 ms; a check that has *started* and is still running then fails its own loop with "the condition took longer than 200 ms to evaluate". The problem is a condition that is **one long function call** (for example `sets.equivalent` or `sets.intersects` over lists of thousands of elements, about a second, and up to about 9 s for a call built from literals within the size caps). Its loop fails at 200 ms, but the call cannot be interrupted, so it **keeps its thread until it returns**.

## Known limits

None of these affect a workflow with sensible conditions. They matter if users can write arbitrary conditions on a shared platform.

### One user's slow conditions delay other users' loops

While slow conditions hold all 4 threads, the loop checks of every other run find no free thread. Nothing is recorded for them and Temporal retries the workflow task, so the loop **finishes normally once a thread is free: it is delayed, never failed**. This crosses tenants, because the threads are shared.

- **How long.** The retry is paced by Temporal: once at once, then at growing intervals of at least the 10 s workflow-task timeout (measured gaps: 10, 10, 15, 18, 27, 47, 90, 143 and 270 s). So a delayed loop waits from a few seconds to a few minutes. Measured, delayed runs finished 11 to 22 seconds late on an idle orchestrator, and 55 to 130 seconds late on one limited to half a CPU under load.
- **What you see.** One warning per delayed check ("… nothing is recorded and the workflow task is retried"), naming the loop, the check and the workflow run, never a variable value. Each retry after the first also logs an **error with a stack trace from the Temporal SDK** (`Failure processing workflow task … ConditionEvaluationUnavailable`). That is expected and not a fault.
- **What to do.** Find the run that holds the threads (the warning for the *abandoned* check names it) and ask its owner to simplify the condition, or terminate it.

### A run that starves itself

When **one run** has more parallel loops with very slow conditions (one long function call each) than there are threads (5 or more), and their checks fall into the same workflow task, its own abandoned calls hold all 4 threads. Its remaining check is retried, and every retry evaluates the checks of that task again, so the run keeps retrying and stays `RUNNING` and makes no progress. Measured with 5 such loops, it was still `RUNNING` after 12 minutes, with retry gaps growing to 270 s.

Until it is terminated, each retry takes all 4 threads again for up to about 9 s, so it keeps **delaying the loop checks of every other run** (they still finish).

**Recover:** terminate the run (`POST /api/v1/workflow/{id}/terminate`, or the workbench). The run is then shown as `TERMINATED`, also in the run record.

### Many slow checks in one workflow task

Each check waits at most about 250 ms, but there is **no limit for all the checks that fall into one workflow task**. Many parallel loops whose members finish together, each with a slow condition, add up. Measured with `sets.equivalent` over two 9,000-element lists, 24 loops made a 6.3 s task and 30 loops a 7.9 s task (both finished). At about 40 such loops the task passes Temporal's default 10 s workflow-task timeout: nothing is recorded, every retry evaluates all the checks again, and the run stays `RUNNING` (48 loops with a slow macro condition were still `RUNNING` after 45 s, with 4 task timeouts and no recorded check).

**Recover:** terminate the run. **Prevent:** keep conditions cheap, compare flow variables instead of lists, and do not run tens of parallel loops with heavy conditions.

### Terminate waits about 5 seconds

`terminate` first sends a signal, then asks Temporal to terminate the run 5 seconds later, and records `TERMINATED` after that. A run that ends on its own within those 5 seconds keeps the status it ended with. `cancel` is unchanged and has no such record: a run that cannot handle the cancellation stays `RUNNING`, which is why you terminate a stuck run rather than cancel it.

## Iteration ceiling

Every node run inside a loop adds about 10 events to the run's Temporal history and every condition check adds 1. A loop stops with an error at 40,000 events (Temporal's limit is 51,200). A loop with 1 node inside can run about 3,636 iterations, with 3 nodes about 1,290, with 10 nodes about 396. The validator warns when `maxIterations` may exceed this.
