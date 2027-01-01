---
sidebar_label: "🔁 Loop"
sidebar_position: 5
---

# Loop

<Lead>

The **Loop** node repeats a group of nodes until a condition stops holding. Use it to page through an API, poll for a result or retry a step without copying nodes or leaving the graph model. The condition is a [CEL](https://cel.dev) expression over the flow variables that the nodes inside the loop set.

</Lead>

<Badges>
  <Badge color="purple">Built-in node</Badge>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="amber">CEL conditions</Badge>
  <Badge color="green">Runs inside the orchestrator</Badge>
</Badges>

Unlike the nodes of a [feature worker](../architecture/node-model.md), the Loop has no worker and no activity. The [orchestration service](../architecture/orchestration-service.md) runs it itself and registers it at start-up, so it appears in the node registry under the category **Flow Control**. How it works inside is described in [Loops: how they run](../architecture/loops.md).

## How a loop runs

Nodes inside a loop are its **members**. A loop runs its members as one *iteration*, in their normal order, then checks the condition. While the condition holds and the iteration limit is not reached, it resets the members and runs them again. Nodes after the loop start only when the loop has finished, and they receive the outputs of the **last** iteration.

```mermaid
flowchart LR
  S["Set seed"] --> L
  subgraph L ["🔁 Loop: Fetch until done<br/>while hasMore is true, max 50"]
    direction LR
    F["Fetch page"] --> P["Parse page"] --> A["Append rows"]
  end
  L --> W["Write table"]

  classDef core fill:#ec489933,stroke:#ec4899,stroke-width:2px
  classDef worker fill:#06b6d433,stroke:#06b6d4,stroke-width:2px
  class S,W core
  class F,P,A worker
```

The edges in the workflow are always between real nodes (`Set seed → Fetch page`, `Append rows → Write table`); the loop box itself has **no ports** and never has an edge.

- An edge may enter the loop (into a member) and an edge may leave it (from a member).
- A path may **not** leave the loop and come back into it through an outside node (`X1 → Y → X2`, with `X1` and `X2` inside and `Y` outside). `Y` could not run between two iterations, so the validator rejects it.
- Loops can be nested. A node belongs to its innermost loop.

## Build a loop in the workbench

1. In the workflow editor, find **Loop** under **Flow Control** in the Node Explorer and drag it onto the canvas.
2. Drag nodes into the Loop box to make them members. Drag a member outside the box to remove it. When loops are nested, a node dropped into the innermost box belongs to that loop.
3. Select an expanded Loop and drag its resize handles to fit its members. The resize limit prevents shrinking the box past its direct members. Use **collapse** in the header to hide the members; the collapsed box shows the member count. Use **expand** to show them again.
4. To remove a Loop, select it and delete it. Choose **Delete members**, **Keep members**, or **Cancel** in the prompt. Keeping members removes the Loop but leaves its nodes on the canvas in their existing positions.

Connect workflow edges to member nodes, not to the Loop box: loops have no connectable ports. A drop that would create a cycle across a loop boundary is refused.

### Set the loop condition

Open Loop settings with the header's settings button or by double-clicking the Loop. Edit **Condition** in either mode:

- **Builder** gives you a visual editor for supported comparisons over flow variables and literals, including nested `and`/`or` groups and group negation. A condition that fits this shape opens in the builder.
- **CEL** lets you write the full condition expression directly. Nonempty expressions the builder cannot represent stay in CEL mode; the dialog explains why the builder is unavailable and shows a CEL-only warning. **Replace with a new builder condition** asks for confirmation before replacing the current expression.

The dialog checks the condition against workflow validation and displays its feedback. If validation is unavailable, it says the condition was not checked; it does not report it as valid.

## Settings

| Setting | Values | Default | Meaning |
|---------|--------|---------|---------|
| `condition` | a CEL expression, 1 to 2,048 characters | `vars["hasMore"] == true` | The loop repeats while this is `true`. See [the condition](#the-condition). |
| `check` | `after`, `before` | `after` | `after`: the members run at least once and the condition is checked after each iteration. `before`: it is checked before each iteration, so the loop may run zero times. |
| `maxIterations` | 1 to 10,000 | `50` | The loop never runs more often than this. See [how many iterations are possible](#how-many-iterations-are-possible). |
| `onLimit` | `fail`, `stop-with-warning` | `fail` | What happens when the limit is reached and the condition still holds. `fail`: the loop and the run fail. `stop-with-warning`: the loop ends with a warning and the nodes after it run with the last iteration's outputs. |
| `onNonBooleanResult` | `fail`, `treat-as-false` | `fail` | What happens when the condition returns something that is not `true` or `false` (only possible for a condition whose type is decided at run time, such as `vars["hasMore"]`). `fail`: the loop and the run fail. `treat-as-false`: the loop stops as if the condition were false and ends with a warning. |

All five properties are required and no others are allowed. A check with `check: before` that is false at once ends the loop successfully without running any member; the members, and the nodes that need their outputs, are skipped.

## The condition

The condition is a CEL expression over `vars`, the map of the flow variables the loop sees after an iteration. It must end in `true` or `false`.

```
vars["hasMore"] == true
vars["page"] < 10 && vars["hasMore"]
"nextCursor" in vars && vars["nextCursor"] != ""
vars["items"].exists(i, i.status == "PENDING")
!vars["status"].matches("^(DONE|FAILED)$")
vars[?"retries"].orValue(0) < 3
```

- **Read a variable as `vars["name"]`.** Always write it this way: names with dots work too, such as the [default flow variables](#flow-variables-in-a-loop) `vars["restNode_3.durationMs"]`. `vars.name` also works for plain names.
- **Check that a variable is set** with `has(vars.name)` (plain names) or `"name" in vars` (any name), or read it with a default: `vars[?"name"].orValue(0)`.
- **A variable that is not set is an error**, unless the result does not depend on it (`vars["missing"] || true` is `true`). `"a" == 1` is `false`, but `"a" > 1` is an error. Integers and doubles compare by value (`vars["page"] < 2.5`).
- **A member of the loop must set the variables the condition reads.** See [Set a flow variable for a loop](../contributing/create-new-nodes/recipes.md#set-a-flow-variable-for-a-loop-condition).

### What you can use

| Group | Available |
|-------|-----------|
| Operators | `&& \|\| ! ?: + - * / % == != < <= > >= in`, indexing, field selection |
| Macros | `has`, `all`, `exists`, `exists_one`, `map`, `filter` |
| Standard functions | `size`, `int`, `double`, `string`, `bool`, `bytes`, `type`, `dyn`, `matches`, `contains`, `startsWith`, `endsWith`, `timestamp`, `duration`, and the timestamp accessors such as `getHours()` |
| Strings | `lowerAscii`, `upperAscii`, `trim`, `replace`, `split`, `substring`, `indexOf`, `join`, `format`, … |
| Math | `math.greatest`, `math.least`, `math.abs`, `math.round`, `math.sqrt`, … |
| Lists | `lists.range`, `slice`, `flatten`, `distinct`, `reverse`, `sort`, `sortBy` |
| Sets | `sets.contains`, `sets.equivalent`, `sets.intersects` |
| Regex | `regex.extract`, `regex.extractAll`, `regex.replace` |
| Encoders | `base64.encode`, `base64.decode` |
| Bindings | `cel.bind(name, value, expression)` |
| Optional values | `vars[?"x"]`, `vars.?x`, `orValue`, `hasValue`, `optional.of`, … |
| Two-variable macros | `vars.all(k, v, …)`, `exists`, `existsOne`, `transformList`, `transformMap` |

Not available: `now()` or any other clock (a loop condition must give the same answer on every replay), protobuf messages and your own functions.

### Limits

The condition runs inside the orchestrator, for every iteration of every run, so its cost is bounded.

| Limit | Value |
|-------|-------|
| Length of the condition | 2,048 characters |
| Nesting of brackets | 32 levels |
| Iterations of all macros together, per check | 1,000 |
| Elements in any list or map | 10,000 |
| Characters in any string or bytes value | 100,000 |
| Regular expression program size | 1,000 |
| Time for one check | 200 ms |

A macro or `cel.bind` must not re-use a name that an enclosing one already binds, and must not bind `vars`.

The validator checks the condition when the workflow is validated or started. It reports one error per loop that names the problem and its column, for example an unknown function such as `now()`, a syntax error, a result that is neither `bool` nor dynamic, or a bad regular expression literal. It also warns when a condition reads no flow variable (it can never change) and when `maxIterations` is probably too high for the run history (see below).

:::tip[Keep conditions cheap]
Compare flow variables in the condition and do any heavy work in a node inside the loop that sets a variable (`vars["changed"] == true`). A normal condition takes well under a millisecond. A condition that is one long function call (for example `sets.equivalent` over lists of thousands of elements) fails its loop at 200 ms and can delay other runs. See [Operating loops](../deployment/loops-operations.md).
:::

## Flow variables in a loop

Flow variables are how iterations talk to each other and to the condition.

- After each iteration, every flow variable set by any member is **carried into the next iteration's first members** (the members with no input from another member), on top of the values that come from outside the loop.
- When two members set the same variable, the one later in the run order wins, and a variable set once stays carried.
- Every member and the loop's condition also get a read-only flow variable `iteration`: the number of the running iteration, starting at 1. In a nested loop a member sees its innermost loop's count. In the condition it is the iteration that just ended (0 in a check before the first iteration), so `vars["iteration"] < 5` works. A value a node sets under this name is ignored, and a node after the loop does not get `iteration`.
- The **condition reads the end-of-iteration set**. A `before` check on the first pass reads the variables that reach the loop from outside.
- Nodes **after the loop** inherit the variables of the last iteration: what its first members received (a variable set only in an earlier iteration included) plus what the members set in it.
- When several nodes outside the loop set the same variable, the one feeding the member that runs earliest in the loop wins, then the lowest input port.

Every node also exports default flow variables (see [Flow variables](../architecture/flow-variables.md) for the full list) such as `restNode_3.executionStatus`, `.durationMs`, `.inputCount` and `.outputCount` (platform 0.0.23+), so a condition can already use `vars["restNode_3.outputCount"] > 0` without any node setting a variable itself.

## Progress, status and failures

While a loop runs, its status is `BUSY` and its progress message reads `Iteration k of max`. The loop's node data also
provides backend-owned `iterationCount` and `maxIterations` values: the count is one-based while running and remains
the most recently entered iteration after the loop ends (or `0` if it never entered one); the maximum is the effective
limit, present only after the loop settings have been validated. These structured values are included in live workflow
updates and stored run snapshots. The progress message is human-readable detail, not the source of the counts. It ends
with one of:

| Status | When | Message |
|--------|------|---------|
| `SUCCESS` | The condition became false | "Finished after k iterations" (singular "iteration" when k is 1), or "Condition was false before the first iteration" (members `SKIPPED`) |
| `WARNING` | The limit was reached with `stop-with-warning`; a non-boolean result with `treat-as-false`; or the loop has nothing to run | e.g. "Condition returned string in iteration 2; treated as false." |
| `FAILED` | See below | The message names the loop and, where it applies, the iteration |
| `SKIPPED` | No member could run in the first iteration, or an edge into the loop is broken | "No node inside the loop could run in iteration 1" |

**A failed loop fails the run.** The run record then says `FAILED` (not `FINISHED`) and the nodes after the loop are skipped. A loop fails when:

- the condition reads a flow variable that is not set (the message names the variable and its column);
- the condition fails to evaluate (for example `vars["s"] > 1` with a string, or a division by zero);
- the condition exceeds a cost limit, including "the condition took longer than 200 ms to evaluate";
- the condition returns something other than `true` or `false` and `onNonBooleanResult` is `fail`;
- the limit is reached and `onLimit` is `fail` ("Loop 'L' reached its limit of N iterations and the condition still holds.");
- a member node fails: there is no next iteration;
- the condition or a setting is invalid at loop start (only possible when the workflow was started without validation, for example directly through Temporal);
- the run history gets close to Temporal's limit.

### When nothing inside the loop can run

- A loop with **no nodes inside it** (the validator warns "Loop 'L' has no nodes inside it."), or with only empty loops inside, runs no iteration. It ends at once with a warning without checking the condition, and the nodes after it run.
- When **no node inside the loop could run** in an iteration (all are skipped, for example because an input is not connected), another iteration would do exactly the same. The loop is skipped without checking the condition, like a node that cannot run, and the nodes after it are skipped too. The run is not failed by this.

## How many iterations are possible

Every member run and every condition check adds events to the run's Temporal history, which Temporal limits to 51,200 events. A node run inside the loop adds about 10 events and each condition check about 1. The loop stops with an error when the history passes **40,000 events**, whatever `onLimit` says. That allows about:

| Nodes inside the loop | Iterations |
|---|---|
| 1 | 3,636 |
| 3 | 1,290 |
| 10 | 396 |

The validator warns when `maxIterations × (nodes inside × 10 + 1)` is over 40,000. Move work that does not need to repeat out of the loop to allow more iterations.

## Loops in the workflow JSON

A workflow is the same JSON as before (see [Orchestration Service](../architecture/orchestration-service.md)); a loop adds two optional fields and a node type.

| Field | On | Meaning |
|-------|----|---------|
| `type: "Loop"` | the loop node | The React Flow node type of a loop box. Its `data.nodeModel` (and `data.id`) is `org.projectcontinuum.core.builtin.Loop`. Registered nodes keep `type: "BaseNode"`. |
| `parentId` | a member | The id of the **innermost** loop the node is inside. The member's `position` is then relative to that loop, as in React Flow. |
| `data.collapsed` | the loop node | Editor state: whether the loop box is shown collapsed. It does not change how the loop runs. |

Both new fields are omitted when unset, so a workflow without loops serializes exactly as before, and unknown properties of a node (editor-only React Flow fields such as `extent`, `style` or `zIndex`) are ignored instead of rejected. Every workflow also carries the required [format `version`](../architecture/api-request-rules.md#workflow-format-version). A trimmed example, with the loop `L` holding the node `fetch`:

```json
{
  "version": 1,
  "name": "examples/paged-fetch.cwf",
  "nodes": [
    {
      "id": "L",
      "type": "Loop",
      "position": { "x": 330, "y": 0 },
      "width": 520,
      "height": 320,
      "data": {
        "id": "org.projectcontinuum.core.builtin.Loop",
        "nodeModel": "org.projectcontinuum.core.builtin.Loop",
        "title": "Loop",
        "collapsed": false,
        "properties": {
          "condition": "vars[\"hasMore\"] == true",
          "maxIterations": 50,
          "onLimit": "fail",
          "onNonBooleanResult": "fail",
          "check": "after"
        }
      }
    },
    {
      "id": "fetch",
      "type": "BaseNode",
      "parentId": "L",
      "position": { "x": 40, "y": 60 },
      "data": { "id": "…", "nodeModel": "…", "properties": {} }
    }
  ],
  "edges": [ "…edges only ever name real nodes like fetch, never L…" ]
}
```

### Validation errors

`POST /api/v1/workflow` (start), `POST /api/v1/workflow/validate` and `POST /api/v1/workflow/schedule` check loops like any other node, and also report:

| Problem | Where it shows |
|---------|----------------|
| `type: "Loop"` without the loop `nodeModel`, or the reverse | error on the node |
| A `parentId` that is not a node of the workflow, or not a loop | error on the node |
| A parent chain that loops back to itself (`'k' -> 'L' -> 'k'`) | error on the node |
| An edge whose source or target is a loop ("A loop has no ports; connect the nodes inside it instead.") | error on the edge |
| A path that leaves a loop and comes back through an outside node | error on the loop |
| A property outside the Loop's schema (`maxIterations` not 1 to 10,000, an unknown `onLimit`, …) | error on the loop property |
| An invalid condition | one error on the loop's `condition`: "Loop 'L': the condition `<reason>`: `<CEL message>` (column n)." |
| A loop with no nodes inside, a condition that reads no flow variable, a `maxIterations` that may exceed the history budget | warnings (never block a start) |

Every node id, loops included, must also follow the [node id rule](../architecture/api-request-rules.md#node-ids) (1 to 64 letters, digits or underscores), and `parentId` names such an id.

`validate` returns these with `valid: false` and HTTP 200; start and schedule return HTTP 400. A loop is never reported as "not connected". Nothing else about these endpoints changed: no new endpoint, status code or operation id.

Both new fields are part of the [OpenAPI spec](https://github.com/projectcontinuum-org/continuum-platform-core/blob/main/docs/api/continuum-api-server.openapi.yaml) (`WorkflowNode.parentId`, `NodeData.collapsed`); regenerate clients from it to get them. Older clients keep working because both fields are optional.

## Loops with the workflow tools

The six MCP tools that AI agents use to build workflows keep their names and parameters. A node of the compact spec has a new optional `parent`: the **key** of the loop it is inside. A loop is a spec node whose `nodeId` is `org.projectcontinuum.core.builtin.Loop`; its `properties` are the settings above. Edges never name a loop.

`validateContinuumWorkflow` applies all the loop rules above, including the condition check, and is authoritative for the condition. `buildContinuumWorkflow` emits the loop as a box (`type: "Loop"`, `collapsed: false`) listed before its members, each member with `parentId` and a position relative to the box. The box grows to hold its members (40 px padding, 60 px header, at least 520 × 320).

## What a run looks like

A run's snapshot shows the loop's `data.status`, `data.iterationCount`, `data.maxIterations` when a valid effective limit
was established, `data.nodeProgress.message`, a display-only `$variable` output (the variables carried into its last
iteration) and, when it failed, its `$error` text. The workbench uses the structured iteration fields for the count
label; it does not parse the progress message to recover counts. Progress counts only the real nodes, never the loop,
and never goes down even though a loop resets its members between iterations.

In the workbench run viewer, open a run to see the Loop and its members. While it is running, the Loop shows progress such as **Iteration 9 of 40**; when it finishes, the Loop shows its final status and message, for example **Warning — Stopped at the limit of 3 iterations**. Expand a collapsed Loop to inspect its members. Member and nested-Loop statuses show the final iteration's results.

Every node in the run viewer has a **Settings** button (gear) that opens the node's configuration read-only: the Properties and Retry Policy tabs show exactly how the node was set for that run, with every field read-only and Save disabled. A **View outputs** button (table icon) appears on a node only when that node produced outputs; it opens the **Node Outputs** dialog, where **Outputs** and **Flow Variables** are shown on separate tabs. Double-clicking a node with outputs opens the same dialog. The editor-only Play, Reset and availability controls do not appear in the run viewer.

## Related

<CardGrid cols={3}>
  <Card icon="🏗️" title="Loops: how they run" color="pink" doc="architecture/loops">
    Iteration engine, the condition module, recorded outcomes and the evaluation threads.
  </Card>
  <Card icon="☸️" title="Operating loops" color="amber" doc="deployment/loops-operations">
    Upgrade order, shared evaluation threads, known limits and how to recover a stuck run.
  </Card>
  <Card icon="🧩" title="Set a flow variable" color="cyan" doc="contributing/create-new-nodes/recipes">
    How a node you write drives a loop condition.
  </Card>
</CardGrid>
