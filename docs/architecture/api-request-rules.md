---
sidebar_label: "🛡️ Ids & Request Rules"
sidebar_position: 7
---

# Ids and request rules

<Lead>

What the platform accepts from a client: the ids that address a run, the rule every node id follows, and the checks the API server and the credentials server apply to a JSON request body before they store anything. Read this when you write workflows by hand, generate them from a script or an AI agent, or build a client against the REST API.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="amber">Breaking for hand-written workflows</Badge>
</Badges>

## One id per run: the workflow id

Every run has one id, its **workflow id**. Starting a workflow (`POST /api/v1/workflow`) returns it, and you use it for everything else about that run:

| What | Endpoint |
|------|----------|
| Run record and history | `GET /api/v1/workflow-runs/{workflowId}` |
| Cancel, terminate | `POST /api/v1/workflow/{workflowId}/cancel`, `/terminate` |
| Node output preview | `GET /api/v1/data/{workflowId}/nodes/{nodeId}/outputs/{outputId}` (see [Data Format](./data-format.md#reading-an-output)) |

Temporal also gives each execution an internal *run id*. The platform does not use it anywhere: not in the API, not in the run record, not in the status events and not in the storage paths.

An ad-hoc run gets a random UUID as its workflow id. A run started by a schedule gets `<scheduleId>-<scheduled start time in RFC 3339 UTC>`, for example `8cb9f94b-84f3-44b3-8e38-3e477d5578c4-2026-12-01T16:03:43Z`. That id contains `:`, and the node output endpoint accepts it.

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
| API server | `POST /api/v1/workflow`, `/workflow/validate`, `/workflow/schedule`, `/node-explorer/nodes/task-queues` | `detail`, `pointer`, one entry in `errors`, empty `warnings` (the same shape as a rejected workflow, so a client that lists `errors` shows it) |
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

Invalid JSON, or JSON of the wrong shape, keeps its **400** "Bad Request" with the detail "Failed to read request". On the four API server endpoints above it now also carries one `errors` entry with that detail and an empty `warnings`, so every refused body there has the same shape.

## Related

- [Data Format](./data-format.md): where node outputs are stored and how to read them
- [Flow variables](./flow-variables.md): default variable names built from the node id
- [Loop](../feature-nodes/loop.md#loops-in-the-workflow-json): node ids and `parentId` in the workflow JSON
- [Helm charts: upgrading](../deployment/helm-charts.md#upgrade)
