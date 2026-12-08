---
sidebar_label: "🛡️ Ids & Request Rules"
sidebar_position: 7
---

# Ids and request rules

<Lead>

What the platform accepts from a client: the ids that address a run, how a schedule is named and how its runs are found, the format version every workflow carries, the rule every node id follows, and the checks the API server and the credentials server apply to a JSON request body before they store anything. Read this when you write workflows by hand, generate them from a script or an AI agent, or build a client against the REST API.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="amber">Breaking for hand-written workflows</Badge>
</Badges>

## One id per run: the workflow id

Every run has one id, its **workflow id**. Starting a workflow (`POST /api/v1/workflow` or `POST /api/v1/workflow/partial`) returns it, and you use it for everything else about that run:

| What | Endpoint |
|------|----------|
| Run record and history | `GET /api/v1/workflow-runs/{workflowId}` |
| Cancel, terminate | `POST /api/v1/workflow/{workflowId}/cancel`, `/terminate` |
| Node output preview | `GET /api/v1/data/{workflowId}/nodes/{nodeId}/outputs/{outputId}` (see [Data Format](./data-format.md#reading-an-output)) |

For a cached output that a [partial run](./partial-runs.md) reused or preserved for an unrelated node, you can read it with either the partial run's workflow id or the id of the run that produced the file. A read through the partial-run id is allowed only when the caller owns both runs; the partial run's record keeps the producer's reference ([details](./partial-runs.md#reading-the-outputs-of-a-partial-run)).

Temporal also gives each execution an internal *run id*. The platform does not use it anywhere: not in the API, not in the run record, not in the status events and not in the storage paths.

An ad-hoc run gets a random UUID as its workflow id. A run started by a schedule gets `<scheduleId>-<scheduled start time in RFC 3339 UTC>`, for example `8cb9f94b-84f3-44b3-8e38-3e477d5578c4-2026-12-01T16:03:43Z`. That id contains `:`, and the node output endpoint accepts it.

The workflow you send has **no id of its own**. A workflow (the body of `POST /api/v1/workflow`, the content of a `.cwf` file) used to carry an `id` that the workbench computed from the file path, but nothing read it: the server always assigns the run id and the schedule id itself. The field is gone from the model, the API and new `.cwf` files. If you maintain workflow files by hand, delete the `"id"` at the top level of the file (the `id` of each node and edge stays).

## Schedules, their workflow and their runs

A schedule (`POST /api/v1/workflow/schedule`) has two names that do different jobs:

| Field | What it is |
|-------|------------|
| `name` | A **free label** your client chooses, such as `nightly`. It is unique per owner by convention only: the platform does not enforce it, does not parse it and puts no format on it. `GET /api/v1/workflow/schedule?name=` is an exact match on this label. |
| `continuumWorkflowModel.name` | The **workflow** the schedule runs: its real path, for example `examples/text-cleanup.cwf`. It is checked like the `name` of a workflow you start, so a path that is valid for a start is valid here. |

There is no naming convention for the schedule `name`. In particular the label does not have to contain the workflow path, and nothing may be read out of it. To find the schedules of a workflow, list the schedules and compare `continuumWorkflowModel.name`; there is no server-side filter by workflow.

```json
{
  "name": "nightly",
  "cronExpression": "0 2 * * *",
  "timeZone": "Europe/Berlin",
  "continuumWorkflowModel": {
    "version": 1,
    "name": "examples/text-cleanup.cwf",
    "active": true,
    "nodes": [],
    "edges": []
  }
}
```

**What a scheduled run carries.** Every run the schedule starts has the workflow's name as its `workflowUri`, the same value a run you start by hand from that workflow has, so manual and scheduled runs of one workflow belong together. It also has `scheduleId`, the id of the schedule. The run list returns both.

**Listing a schedule's runs.** `GET /api/v1/workflow-runs` takes an RSQL `filter`. `scheduleId` is a UUID, so these forms work:

| You want | Filter |
|----------|--------|
| The runs of one schedule | `scheduleId==<uuid>` |
| Every scheduled run | `scheduleId=isnotnull=true` |
| Runs started directly (and runs of deleted schedules, see below) | `scheduleId=isnull=true` |

Combine them with the usual clauses using `;` (and), for example the runs of one schedule of one workflow: `workflowUri=="examples/text-cleanup.cwf";scheduleId=="8cb9f94b-84f3-44b3-8e38-3e477d5578c4"`. The UUID may be quoted or not. Do not write `scheduleId==null` (or `!=null`): `null` is not a UUID, so the server answers **400**. Use `=isnull=true` and `=isnotnull=true`.

**Deleting a schedule detaches its runs.** When a schedule is deleted (`DELETE /api/v1/workflow/schedule/{scheduleId}`), the runs it already started stay in the history, but their `scheduleId` is cleared. From then on they match `scheduleId=isnull=true` together with the runs started directly, and no filter on the deleted schedule's id selects them. The run record does not remember the schedule's label, so the platform cannot tell these runs from manual ones afterwards.

**In the workbench.** The Schedule dialog stores the label you type as `name` and the open workflow's path as `continuumWorkflowModel.name`. (The workbench accepts only letters and digits in the label; the platform itself has no such limit.) The **Workflow Runs** tree shows one node per workflow, with one group under it for each schedule that runs the workflow, captioned with the schedule's label and sorted by label, followed by the group **(manual / deleted schedules)** for runs without a schedule link. A group that has no runs in the selected time range is not shown, and each group pages its own runs ("Load more…"). If the schedule list cannot be loaded, the tree still shows the runs without a schedule and one **(scheduled runs)** group with all scheduled runs, so no run is hidden; only the labels are lost.

:::warning[Runs stored under the old schedule name]
Earlier workbench builds stored `<workflow path>/<label>.schedule` as the schedule's `name` **and** as its workflow name, so those schedules' runs carry that string as `workflowUri`. Nothing recognises that form any more and nothing is migrated: such schedules are not listed under their workflow, and their old runs appear as a workflow of their own. See [Helm charts: upgrading](../deployment/helm-charts.md#upgrade).
:::

## Workflow format version

Every workflow carries a **`version`**: an integer that says which layout the workflow has, that is, what a `.cwf` file and the request body look like. It is not an edit counter. It changes only when the platform changes the workflow layout, so a server can tell a workflow written for a layout it does not know from one it can run, instead of misreading it.

```json
{
  "version": 1,
  "name": "examples/text-cleanup.cwf",
  "active": true,
  "nodes": [],
  "edges": []
}
```

| | |
|---|---|
| Required | Yes, with no default. A body without `version` is a **400** ("Failed to read request"). |
| JSON type | Strictly a JSON integer token fitting a signed 32-bit integer. Decimal or exponent numbers (including `1.0` and `1e0`), strings, booleans, `null`, arrays, objects and overflow values are rejected with **400**; the error says that `version` must be a JSON integer. |
| Supported range | `1` to `1` today (both ends included). Zero and negative values are never valid. |
| Written by | The workbench (on every save and for every new file), the MCP workflow builder and the KNIME scheduler write the newest supported version. |

**Where it is checked.** The same check runs on `POST /api/v1/workflow` (start), `POST /api/v1/workflow/validate` and `POST /api/v1/workflow/schedule` (create a schedule), before anything is saved or started.

| Where | Result for an unsupported version |
|-------|-----------------------------------|
| Start and create a schedule | **400** `application/problem+json`, title "Invalid workflow", with the message below in `errors`. Nothing is saved and nothing is started. |
| `POST /api/v1/workflow/validate` | 200 with `valid: false` and the same message. |

The message reads: *The workflow format version 2 is not supported. This server accepts version 1: set "version" to a supported value in the workflow.* When the range is wider than one version it reads "versions 1 to 3".

The strict-type message reads: *The workflow "version" must be a JSON integer (a whole number such as 1 that fits in 32 bits). A decimal number (even 1.0 or 1e0), a string, a boolean, null, an array or an object is refused.* A missing `version` remains the separate "Failed to read request" error.

**In the workbench.** A `.cwf` file whose `version` is a number outside the supported range, or is not a whole number (for example `"1"` or `1.5`), is **not opened**. The editor shows an error with the file name, the version it found and the range it supports, leaves the file untouched and refuses to save over it. A file with no `version` still opens and gets the newest supported version with the next save. A supported version is kept as it is when you save.

## Node ids

A node id is the node's key in the workflow (`nodes[].id`, also used by edges and by a loop member's `parentId`). It must be **1 to 64 letters (`A-Z`, `a-z`), digits or underscores**:

```text
^[A-Za-z0-9_]{1,64}$
```

| Valid | Not valid |
|-------|-----------|
| `1`, `2`, `42` (what the workbench uses) | `skip-me`, `src-x` (hyphen) |
| `fetch`, `fetch_until_done`, `L` | `node.1` (dot), `trigger:1` (colon) |
| `Normalize_2` | a UUID, anything with `/`, `..`, a space or a control character |
| a 64-character name | a 65-character name |

**Why so strict.** A node id ends up in many places that each reject different characters: the worker uses it as a folder name and as part of the object-storage key, the run record (PostgreSQL `jsonb`) cannot store a NUL, and the id is part of the default [flow variable](./flow-variables.md) names and of URLs. One allow-list closes all of these at once.

**Where it is checked.**

| Where | Result for a bad node id |
|-------|--------------------------|
| `POST /api/v1/workflow` (start) and `POST /api/v1/workflow/schedule` (create a schedule) | **400** `application/problem+json`, title "Invalid workflow", with one entry in `errors` whose `node` is the id. Nothing is saved and nothing is started. |
| `POST /api/v1/workflow/validate` | 200 with `valid: false` and the same error. |
| The MCP workflow tools that validate or start a workflow | The same error. |
| The worker (second layer, for a run that reaches it some other way) | The node fails at once with a non-retriable error, before any file or object-storage access. |

The message reads: *Node key 'node-1' is not a valid node id: a node id must be 1 to 64 letters (A-Z, a-z), digits or underscores (pattern `^[A-Za-z0-9_]{1,64}$`). Rename the node and update the edges that use it.* Control characters in the id are shown as `\uXXXX` escapes, and a very long id is cut.

:::warning[Hand-written workflows may need new node ids]
Workflows saved by the workbench use numeric node ids and need no change. A workflow written by hand, by a script or by an AI agent that uses ids such as `src-x` or a UUID is now refused. Rename those nodes and update every edge `source`/`target` and every `parentId` that names them.

Renaming a node can also **rename its flow variables**, because their names contain the node id. In a variable name every character other than a letter, digit or underscore was already written as `_`, so replacing `-` or `.` with `_` (`fetch-1` to `fetch_1`) keeps `restNode_fetch_1.durationMs` as it was. Any other rename, for example a UUID to `fetch`, changes the names (to `restNode_fetch.durationMs`): update the loop conditions and nodes that read them.
:::

## JSON request bodies

### No NUL character anywhere

The API server and the credentials server refuse a JSON request body that contains a NUL character (`\u0000`) **anywhere**: in any string value or object key, however deep. PostgreSQL cannot store a NUL, so without this check such a body would fail with a 500 when it is saved (or, in a credential value, be stored). The check runs before the body is bound, so nothing is validated, saved, encrypted or sent to Temporal.

The answer is a **400** `application/problem+json` titled "Invalid request body". Its `detail` names the place as a JSON pointer, and `pointer` repeats it. Neither contains the NUL nor the value it was in:

```json
{
  "type": "about:blank",
  "title": "Invalid request body",
  "status": 400,
  "detail": "The request body contains a NUL character (\\u0000) at '/nodes/1/data/properties/text'. NUL cannot be stored; remove it from every string value and object key.",
  "instance": "/api/v1/workflow",
  "pointer": "/nodes/1/data/properties/text",
  "errors": [
    { "message": "The request body contains a NUL character (\\u0000) at '/nodes/1/data/properties/text'. NUL cannot be stored; remove it from every string value and object key." }
  ],
  "warnings": []
}
```

| Service | Endpoints | Body of the 400 |
|---------|-----------|-----------------|
| API server | `POST /api/v1/workflow`, `/workflow/partial`, `/workflow/validate`, `/workflow/schedule`, `/node-explorer/nodes/task-queues` | `detail`, `pointer`, one entry in `errors`, empty `warnings` (the same shape as a rejected workflow, so a client that lists `errors` shows it) |
| Credentials server | `POST /api/v1/credentials`, `PUT /api/v1/credentials/{name}`, `POST /api/v1/credential-types` | `detail`, `pointer` and the deprecated `error` (same text as `detail`). The value is never echoed, because it may be a secret. |

Tabs, line breaks and other characters are not affected by this check.

### The body is read in its declared charset

The check reads the body exactly as the server binds it: in the charset its `Content-Type` declares, and as UTF-8 when none is given. A body sent as `application/json;charset=ISO-8859-1` is decoded first, so a declared charset cannot carry a NUL past the check.

| Request | Answer |
|---------|--------|
| JSON body without a charset, or in UTF-8, UTF-16 or UTF-32 | Read as sent. |
| JSON body in another charset (for example `ISO-8859-1`) that decodes cleanly | Accepted (if it has no NUL). |
| JSON body that its declared charset cannot decode | **400** "Invalid request body", without `pointer` and without any part of the body. |
| JSON media type whose `charset` names no known charset (`application/json;charset=klingon`) | **400** "Invalid request body", without `pointer`. |
| Non-JSON media type with an unknown charset (`text/plain;charset=klingon`) | **415**, unchanged. |

Send JSON as UTF-8 and you never meet these cases.

### Malformed bodies

Invalid JSON, or JSON of the wrong shape, keeps its **400** "Bad Request" with the detail "Failed to read request". On the API server endpoints above it now also carries one `errors` entry with that detail and an empty `warnings`, so every refused body there has the same shape.

## Related

- [Partial runs](./partial-runs.md): `POST /api/v1/workflow/partial` and its request rules
- [Data Format](./data-format.md): where node outputs are stored and how to read them
- [Flow variables](./flow-variables.md): default variable names built from the node id
- [Loop](../feature-nodes/loop.md#loops-in-the-workflow-json): node ids and `parentId` in the workflow JSON
- [Helm charts: upgrading](../deployment/helm-charts.md#upgrade)
