---
sidebar_label: "🎯 Partial Runs"
sidebar_position: 8
---

# Partial runs

<Lead>

A partial run executes only what one **target** node needs and reuses the outputs that earlier runs already produced. You get the target's result quickly, without re-running unrelated nodes or nodes whose data you already have.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="pink">REST API + Temporal workflow</Badge>
</Badges>

To run part of a workflow from the editor without calling the API yourself, see [Run part of a workflow in the editor](../getting-started/run-part-of-a-workflow.md). The editor keeps the outputs of its own earlier runs in memory and sends them as `nodeToOutputsMap`.

## Starting a partial run

`POST /api/v1/workflow/partial` starts one run. The body has three fields:

| Field | Required | Meaning |
|-------|----------|---------|
| `workflow` | yes | The whole workflow (the content of a `.cwf` file), exactly as for `POST /api/v1/workflow`. |
| `targetNodeId` | yes | Id of the node whose result you want. |
| `nodeToOutputsMap` | no | Outputs to reuse: node id → output port id → output. Take it from the `nodeToOutputMap` of an earlier run (`GET /api/v1/workflow-runs/{workflowId}`). An ancestor with a reusable cached result that carries the source ports a running node reads is reused; any other ancestor runs in the same run. A node entry with no output ports, or one containing only failed/error outputs, is invalid. A cached node is only accepted when every node it reads from is cached too (see Validation). Empty or omitted is accepted: all ancestors then run with the target. |

The response is `200` with the new run's workflow id and a list of `warnings`, like a normal start. The run is recorded like any other run, owned by the caller, with `workflowType` `IPartialWorkflow` (a run started with `POST /api/v1/workflow` reports `IContinuumWorkflow`). Status, cancel and terminate work with its workflow id as for any run. The output preview follows reused outputs through the partial-run id after checking that the caller owns both the partial run and the producing run (see [Reading the outputs of a partial run](#reading-the-outputs-of-a-partial-run)). Every call starts a new run.

The Temporal type name changed from `PartialWorkflow` in earlier development builds to the interface-derived name `IPartialWorkflow`. The new worker registers no legacy alias, so any earlier partial execution still open under the old type cannot be processed by the new worker; let those runs finish or terminate them before upgrading.

## What runs, what is reused

| Node | What happens | Status |
|------|--------------|--------|
| The target | Runs. | `SUCCESS` / `FAILED` |
| An ancestor unit of the target with a reusable cached result | Reused; its cached outputs feed descendants (flow variables too). An ancestor loop is reused as a whole when it is fully cached (see Loops), otherwise it runs again as a whole. | `SUCCESS` |
| An ancestor unit without a reusable cached result | Executed in the same run, in dependency order (also when it is cached but lacks a source port a running node reads). | `SUCCESS` |
| Everything else: nodes downstream of the target and unrelated nodes | Never scheduled. | `NOT_REQUESTED` |

An unrelated node that had a cached output keeps it: the output stays in the run's `nodeToOutputMap`, so a later partial run can take it as a cached output. `NOT_REQUESTED` means "not part of this run", even when the node holds data. These nodes count as done in the progress, so a partial run ends at 100%. If a required node fails, the run ends as an ordinary run does: the node is `FAILED`, the required nodes after it (up to the target) are `SKIPPED`, nodes that were not requested stay `NOT_REQUESTED`, and the run is `FAILED`.

The outputs a partial run reuses, and those it keeps for unrelated nodes, are still the files of the run that produced them. The record holds that earlier reference, not a copy under the partial run. The API follows that reference through the partial-run id only after checking same-owner access to both runs: see [Reading the outputs of a partial run](#reading-the-outputs-of-a-partial-run).

**Example.** Take `A → B → C` and `A → D`, with `A` and `B` cached and `C` as target. Only `C` runs and receives `B`'s cached output. `A` and `B` show `SUCCESS`, and `D` is `NOT_REQUESTED`. If `A` has no cached result, `B` must not be cached either: `B` was computed from `A`, so the request is rejected (400) instead of reusing `B` on top of an `A` that would run again. Without a cached `B`, `A` simply runs; with an empty cache `A`, `B` and `C` all run.

### Loops

A loop is treated as one unit. A target inside a loop runs the whole enclosing loop, and a node of a loop cannot be targeted alone. A loop that is an ancestor of the target is **reused as a whole** when it is fully cached: every node inside it (nested loops included) has a reusable cached result (an entry for the loop node itself is optional, since a loop without carried variables produces none; a present but failed one stops reuse), and everything the loop reads from is cached on the port it reads and does not run again. The loop and its members then show `SUCCESS`, no iteration runs, and the node after the loop receives the cached outputs. If any of that is missing, the loop re-runs completely and any cached outputs given for its nodes are dropped and replaced (this is not an error). A loop that holds the target always runs. If a node the loop reads from runs again, the loop runs again too. A loop that is not needed never starts. See [Loops: how they run](./loops.md).

## Reading the outputs of a partial run

For every table output, the run record keeps a reference `{remote}<producerWorkflowId>/<nodeId>/<executionFolder>/output.<port>.parquet` (see [Data Format](./data-format.md#where-node-outputs-are-stored)). The producer workflow id in it is the run that wrote the file. A partial run writes files only for the nodes it executes; for the others its record keeps the reference you passed in.

The output endpoint, `GET /api/v1/data/{workflowId}/nodes/{nodeId}/outputs/{outputId}` (see [Reading an output](./data-format.md#reading-an-output)), follows the stored producer reference for partial runs. It first checks that the caller owns the requested partial run, then checks that the caller owns the producer run. Missing and foreign producers both return `404 Node output not found`. The shared output cache is used only when the producing run is in a terminal status. Ordinary runs do not follow cross-run references. Both the partial-run id and producer id can therefore read a reused output when the caller owns both runs:

| Node of a partial run | Reference in its record | Read it with the workflow id of |
|-----------------------|-------------------------|---------------------------------|
| Executed (the target or a required loop) | Under the partial run | The partial run |
| Reused, or an unrelated node that kept a cached output | Under the run that produced it | The partial run or the producer run (same owner required) |
| `NOT_REQUESTED`, no cached output | None | Nothing to read: the endpoint answers `404` |

For a reused node, the reference in the partial run's record (`nodeToOutputMap[nodeId][outputId].data`) still identifies the original producer. You can read the output through the partial-run id or directly through that producer id; both requests are scoped to the same caller.

**Example.** In the example above, run `3f2c9a1e-…` produced `A` and `B`, and the partial run `b7d41c05-…` executed `C`. The record of the partial run holds:

| Node | `data` reference in the record |
|------|--------------------------------|
| `A` (reused) | `{remote}3f2c9a1e-…/A/20261203T142501123Z-6f1c2a3b-…/output.data.parquet` |
| `B` (reused) | `{remote}3f2c9a1e-…/B/20261203T142501987Z-0d9e4c11-…/output.data.parquet` |
| `C` (executed) | `{remote}b7d41c05-…/C/20261203T143012456Z-91d0e2f7-…/output.data.parquet` |
| `D` (`NOT_REQUESTED`) | none, because `D` had no cached output |

| Request | Answer |
|---------|--------|
| `GET /api/v1/data/b7d41c05-…/nodes/C/outputs/data` | `200`, one page of the rows of `C`. |
| `GET /api/v1/data/b7d41c05-…/nodes/B/outputs/data` | `200`, the partial run follows its stored reference to run `3f2c9a1e-…` after verifying ownership. |
| `GET /api/v1/data/3f2c9a1e-…/nodes/B/outputs/data` | `200`, one page of the rows of `B`. |
| `GET /api/v1/data/b7d41c05-…/nodes/D/outputs/data` | `404` `Node output not found`, because `D` has no output. |

## When a request is rejected

The API server checks the request in three stages **before** it writes a run row or calls Temporal. The first stage that finds problems answers `400` (`application/problem+json`) listing all problems of that stage. A rejected request starts nothing and leaves nothing behind.

1. **Workflow validation.** The same checks and errors as `POST /api/v1/workflow`.
2. **Partial rules.** Each message names the nodes concerned.
   - `targetNodeId` must be a node of the workflow, and every key of `nodeToOutputsMap` must be a node of the workflow.
   - The target must have **no** output. For a target in a loop, no node of that loop may have one.
   - No node **downstream** of the target may have an output. A downstream loop counts as a whole: an output of the loop node or of any member rejects the request.
   - A node entry with no output ports or one containing only failed/error outputs is not a reusable result and is rejected.
   - **Cached nodes need cached providers.** Every node that has a reusable cached result must read each of its source ports from a node that is cached with a reusable (not failed) result on that port; a missing node, a missing port or a failed port rejects the request and names the cached node and the missing provider(s). The request is rejected as well when such a provider is cached but runs again in the same request: it is a loop the target needs (a required loop that is not fully cached re-runs, so a cached node below it cannot be reused; below a fully cached loop it can), or it must re-run because a node that runs reads another source port of it that is not cached. A cached provider the target does not need does not run and stays valid; cached members inside a required loop that runs are exempt (their outputs are dropped). A loop is judged as a whole: a cached member requires the loop's external inputs to be cached. The target and downstream nodes follow their own rules above. Ancestors with no cache entry and nothing cached below them are fine: they run in the same run, an ancestor loop that is not fully cached runs again as a whole, and an empty map is valid.
3. **Cached output locations (tenant check).** Every table output must be a location `{remote}<workflowId>/<nodeId>/<executionFolder>/output.<port>.parquet` that belongs to the node and port it is sent for, under a run **owned by the caller**. Flow variables go on the `$variable` port as an object. A failed result (`$error`, or status `FAILED`) is not accepted. A location under another tenant's run and one under a run that does not exist give the identical message, and the id is not echoed, so run ids cannot be probed.

A body with a NUL character, an undecodable body, or a malformed one (for example a missing `workflow` or `targetNodeId`) is also `400`. See [Ids and request rules](./api-request-rules.md#json-request-bodies).

The same partial rules run again inside the workflow before anything is dispatched. A request that reaches the workflow another way (for example started with Temporal tooling) and breaks them ends the workflow with a non-retryable failure of type `INVALID_PARTIAL_REQUEST`, and the message names the nodes. Nothing is dispatched or published, and the `Continuum:ExecutionStatus` search attribute of the run is set to failed. The tenant check applies only to the REST endpoint.

## How it is implemented

For node authors and integrators:

- `IPartialWorkflow` is the second Temporal workflow type on the same task queue as `IContinuumWorkflow`, with the method `runPartial(continuumWorkflow, nodeToOutputsMap, targetNodeId)`; the implementation class remains `PartialWorkflow`.
- Both types delegate to one shared run lifecycle, so the DAG loop, loop handling, retries and failure rules are the same. The query (`getWorkflowSnapshot`) and signals (`updateNodeProgressSignal`, `notifyCancelling`, `notifyTerminating`) have the same names on both types, so anything that addresses a run by workflow id works unchanged.
- The cached outputs are seeded into the run's output map. The validator rejects node entries with no ports or only failed/error outputs. The planner reuses cached non-loop ancestors that carry the needed source ports, runs every other required ancestor, reuses a required loop that is fully cached (loop node and every member), re-runs any other required loop fully, and marks other nodes `NOT_REQUESTED`.
- The graph rules are pure code in `continuum-commons`, so the API server and the worker apply the same validation.
- Cached outputs are references to Parquet files under the workflow id of the run that produced them (see [Data Format](./data-format.md)). The record of a partial run keeps those references unchanged, so a reused output is read through the run that produced it ([details](#reading-the-outputs-of-a-partial-run)). Deleting that data makes a node that reads it fail like any other node failure. Nothing in the platform decides which cached outputs are still valid after you edit a node; the caller does.

### Editor preparation

The workflow editor can start a Play without a previously completed run: it sends reusable results from earlier Plays when available, and the platform runs any required ancestors left out of that cache. The editor keeps the cache in memory and can restore it from the `.cwf` wrapper. After a run settles or a Reset changes the cache, a clean saved workflow automatically persists the cache without marking the document dirty; when there are unsaved workflow edits, the results go out with the user's next save. Before reuse, the editor checks node fingerprints and drops entries whose required upstream results are absent. An upstream loop is reused only when its required results and external inputs are reusable; otherwise the whole loop runs again.

Opening or reloading a workflow renders its saved graph immediately. The editor then refreshes node definitions from the registry in the background, applies successful results to the current graph without marking it modified, and warns if a lookup fails. Run and Play wait for the workflow's definition lookups to finish before starting. Each editor uses one shared `p-queue` with up to four lookup tasks at a time; lookups are deduplicated by node type, and a Run or Play joins an existing lookup instead of making a duplicate request. Start-time lookups take priority over queued background refreshes. A start that encounters a node type added during preparation which was not included in the lookups is refused with “The workflow changed while it was being prepared. Try again.” and can be retried against the updated graph. A per-request timeout starts when the lookup leaves the queue, not while it is waiting.

The editor normalizes a copy of the workflow at the API boundary, supplying required request fields without changing the open document or saved `.cwf` file. The same normalization is used for start, partial-run, validation, schedule and flow-variable requests; the workbench implementation is `WorkflowRequestModel.ts`.

## Related

- [Orchestration Service](./orchestration-service.md)
- [Loops: how they run](./loops.md)
- [Ids and request rules](./api-request-rules.md)
- [Data Format](./data-format.md#reading-an-output): where node outputs are stored and how to read them
