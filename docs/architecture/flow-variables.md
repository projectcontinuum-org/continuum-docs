---
sidebar_label: "🏷️ Flow Variables"
sidebar_position: 6
---

# Flow variables

<Lead>

Flow variables are small named JSON values that travel along the edges of a workflow next to the data tables. A node can read the variables it inherits and set its own. The platform and the worker SDK also add some variables by themselves; this page lists all of them.

</Lead>

## How they travel

- Every node's `$variable` output holds **only the variables that node produced** (the ones it set, plus its default variables). The variables a node **inherits** are collected by the [orchestration service](./orchestration-service.md) from all of its ancestors and handed to the worker in the node's `$variable` input.
- When two parents offer the same name with different values, the value from the lower-numbered input port wins and a warning is logged. The same value from two parents is not a conflict.
- Values are never `null`: a variable is either set to a value or absent. Use JSON-friendly values (strings, numbers, booleans, lists, maps).
- The flow variables one node sets may not exceed `continuum.core.worker.flow-variables.max-size-bytes` as JSON (default 64 KiB), or the node fails.
- A failed node's variables are visible in the run (events, the Node Outputs dialog) but never reach downstream nodes, because those are skipped.

## Variables set by the worker SDK for every node (platform 0.0.23+)

Every node run exports these, named `<prefix>.<variable>`. The prefix is the node type in camelCase plus the node's id, for example `restNode_3.durationMs` for node `3` of type `RestNodeModel`. The id keeps the names unique, so two nodes of the same type never overwrite each other. Node ids are 1 to 64 letters, digits or underscores (see [Ids and request rules](./api-request-rules.md#node-ids)), so the id appears in the name as it is.

| Variable | Type | Present |
|----------|------|---------|
| `executionStatus` | String | Always: `SUCCESS` or `FAILED` |
| `errorMessage` | String | Only when the node failed |
| `startTimestamp` | Long (epoch ms) | Always: when the activity started, before the inputs are downloaded |
| `endTimestamp` | Long (epoch ms) | Always: when the activity finished, after the outputs are uploaded |
| `durationMs` | Long | Always: `endTimestamp - startTimestamp` |
| `inputCount` | Map of port id to row count | Process nodes, once their inputs were downloaded |
| `outputCount` | Map of port id to row count | Successful nodes: rows written per output port |

## Variables set by the platform inside loops

| Variable | Type | Who gets it | Value |
|----------|------|-------------|-------|
| `iteration` | Integer | Every node inside a [loop](../feature-nodes/loop.md), and the loop's condition | The running iteration, starting at 1. A nested node sees its innermost loop's count. In the condition it is the iteration that just ended (0 in a `before` check on the first pass). |

`iteration` is **read-only**: a value a node sets under that name is ignored and never carried to the next iteration or inherited downstream. Nodes after the loop do not get it. In a condition read it as `vars["iteration"]`.

## Variables the node sets itself

- **Node code:** take the `ExecutionContext` overload of `execute()` and call `executionContext.setFlowVariable(name, value)`. See [Set a flow variable for a loop condition](../contributing/create-new-nodes/recipes.md#set-a-flow-variable-for-a-loop-condition).
- **Kotlin Script node:** the script has a `flow` object: `flow.get("name")`, `flow.set("name", value)` and `flow.all()`. A value set on one row is visible to the next row, and the final values pass to downstream nodes.
- **Loops:** variables set by members are carried into the next iteration's first members and read by the condition. See [Loops: how they run](./loops.md).

## Reading them

- In a loop condition: `vars["restNode_3.outputCount"]`, `vars[?"hasMore"].orValue(false)`.
- In the workbench: the Node Outputs dialog has a **Flow Variables** tab showing every variable, set or inherited (workbench 0.0.16+).
