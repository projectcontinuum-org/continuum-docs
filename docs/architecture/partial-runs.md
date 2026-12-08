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

## Starting a partial run

`POST /api/v1/workflow/partial` starts one run. The body has three fields:

| Field | Required | Meaning |
|-------|----------|---------|
| `workflow` | yes | The whole workflow (the content of a `.cwf` file), exactly as for `POST /api/v1/workflow`. |
| `targetNodeId` | yes | Id of the node whose result you want. |
| `nodeToOutputsMap` | no | Outputs to reuse: node id → output port id → output. Take it from the `nodeToOutputMap` of an earlier run (`GET /api/v1/workflow-runs/{workflowId}`). Every ancestor unit of the target must already have a reusable cached result, including every required source port along the dependency paths to the target. A node entry with no output ports, or one containing only failed/error outputs, does not satisfy this requirement. Empty or omitted is accepted only when the target has no required ancestor units outside its enclosing loop. |

The response is `200` with the new run's workflow id and a list of `warnings`, like a normal start. The run is recorded like any other run, owned by the caller, with `workflowType` `PartialWorkflow` (a run started with `POST /api/v1/workflow` reports `IContinuumWorkflow`). Status, cancel and terminate work with its workflow id as for any run. The output preview follows reused outputs through the partial-run id after checking that the caller owns both the partial run and the producing run (see [Reading the outputs of a partial run](#reading-the-outputs-of-a-partial-run)). Every call starts a new run.

## What runs, what is reused

| Node | What happens | Status |
|------|--------------|--------|
| The target | Runs. | `SUCCESS` / `FAILED` |
| An ancestor unit of the target with a reusable cached result | Reused; its cached outputs feed descendants (flow variables too). An ancestor loop runs again as a whole. | `SUCCESS` |
| An ancestor unit without a reusable cached result | The request is rejected before anything is dispatched. | No run |
| Everything else: nodes downstream of the target and unrelated nodes | Never scheduled. | `NOT_REQUESTED` |

An unrelated node that had a cached output keeps it: the output stays in the run's `nodeToOutputMap`, so a later partial run can take it as a cached output. `NOT_REQUESTED` means "not part of this run", even when the node holds data. These nodes count as done in the progress, so a partial run ends at 100%. If a required node fails, the run ends as an ordinary run does: the node is `FAILED`, the required nodes after it (up to the target) are `SKIPPED`, nodes that were not requested stay `NOT_REQUESTED`, and the run is `FAILED`.

The outputs a partial run reuses, and those it keeps for unrelated nodes, are still the files of the run that produced them. The record holds that earlier reference, not a copy under the partial run. The API follows that reference through the partial-run id only after checking same-owner access to both runs: see [Reading the outputs of a partial run](#reading-the-outputs-of-a-partial-run).

**Example.** Take `A → B → C` and `A → D`, with `A` and `B` cached and `C` as target. Only `C` runs and receives `B`'s cached output. `A` and `B` show `SUCCESS`, and `D` is `NOT_REQUESTED`. If either `A` or `B` has no reusable result, the request is rejected; the partial run never fills a missing ancestor by executing it.

### Loops

A loop is treated as one unit. A target inside a loop runs the whole enclosing loop, and a node of a loop cannot be targeted alone. A loop that is an ancestor of the target re-runs completely, and any cached outputs given for its nodes are dropped and replaced. A loop that is not needed never starts. See [Loops: how they run](./loops.md).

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
   - Every ancestor unit of the target must already have a reusable result, and every required source port along the dependency paths to the target must be present. A node entry with no output ports or one containing only failed/error outputs is not a reusable result. The target's missing ancestors are never executed as a fallback. An ancestor loop counts as cached when the loop node or any member has an output; the loop itself runs again as a whole.
   - The whole cached set must also be **upstream-closed**: a node with a cached output needs every ancestor cached too. Such a state is what a real run produces, and an output without its ancestors cannot have come from one.
3. **Cached output locations (tenant check).** Every table output must be a location `{remote}<workflowId>/<nodeId>/<executionFolder>/output.<port>.parquet` that belongs to the node and port it is sent for, under a run **owned by the caller**. Flow variables go on the `$variable` port as an object. A failed result (`$error`, or status `FAILED`) is not accepted. A location under another tenant's run and one under a run that does not exist give the identical message, and the id is not echoed, so run ids cannot be probed.

A body with a NUL character, an undecodable body, or a malformed one (for example a missing `workflow` or `targetNodeId`) is also `400`. See [Ids and request rules](./api-request-rules.md#json-request-bodies).

The same partial rules run again inside the workflow before anything is dispatched. A request that reaches the workflow another way (for example started with Temporal tooling) and breaks them ends the workflow with a non-retryable failure of type `INVALID_PARTIAL_REQUEST`, and the message names the nodes. Nothing is dispatched or published, and the `Continuum:ExecutionStatus` search attribute of the run is set to failed. The tenant check applies only to the REST endpoint.

## How it is implemented

For node authors and integrators:

- `PartialWorkflow` is a second Temporal workflow type on the same task queue as `ContinuumWorkflow`, with the method `runPartial(continuumWorkflow, nodeToOutputsMap, targetNodeId)`.
- Both types delegate to one shared run lifecycle, so the DAG loop, loop handling, retries and failure rules are the same. The query (`getWorkflowSnapshot`) and signals (`updateNodeProgressSignal`, `notifyCancelling`, `notifyTerminating`) have the same names on both types, so anything that addresses a run by workflow id works unchanged.
- The cached outputs are seeded into the run's output map. The validator requires reusable results for every ancestor unit and each required source port along the dependency paths; node entries with no ports or only failed/error outputs do not qualify. The scheduler reuses cached non-loop ancestors, re-runs required loops fully, and marks other nodes `NOT_REQUESTED`.
- The graph rules are pure code in `continuum-commons`, so the API server and the worker apply the same validation.
- Cached outputs are references to Parquet files under the workflow id of the run that produced them (see [Data Format](./data-format.md)). The record of a partial run keeps those references unchanged, so a reused output is read through the run that produced it ([details](#reading-the-outputs-of-a-partial-run)). Deleting that data makes a node that reads it fail like any other node failure. Nothing in the platform decides which cached outputs are still valid after you edit a node; the caller does.

## Related

- [Orchestration Service](./orchestration-service.md)
- [Loops: how they run](./loops.md)
- [Ids and request rules](./api-request-rules.md)
- [Data Format](./data-format.md#reading-an-output): where node outputs are stored and how to read them
