---
sidebar_label: "📦 Data Format"
sidebar_position: 4
---

# Data Format

<Lead>

All data passed between workflow nodes is **Apache Parquet** (Snappy-compressed, Avro schema `DataRow`) — not JSON. Each row is a list of **cells**, and every cell carries its own name and a **MIME content type**. That makes a row heterogeneous: a single table can hold a molecule SVG next to a number, a boolean and a binary blob, and the workbench renders each cell by its content type. A node author works in `Map<String, Any>` and never writes an Avro schema — the SDK converts to and from tagged cells.

</Lead>

<Badges>
  <Badge color="green">Apache Parquet</Badge>
  <Badge color="amber">Snappy</Badge>
  <Badge color="purple">Avro schema DataRow</Badge>
  <Badge color="cyan">MIME-typed cells</Badge>
</Badges>

```mermaid
flowchart LR
  A[/"🧩 <b>Node A</b><br/>NodeOutputWriter"/] ==>|"write<br/>output.{portId}.parquet"| S3[("🗄️ <b>MinIO (S3)</b><br/>one Parquet file<br/>per port")]
  S3 ==>|"read<br/>input.{portId}.parquet"| B[\"🧩 <b>Node B</b><br/>NodeInputReader"\]

  classDef ui fill:#8b5cf633,stroke:#8b5cf6,stroke-width:2px
  classDef core fill:#ec489933,stroke:#ec4899,stroke-width:2px
  classDef stream fill:#f59e0b33,stroke:#f59e0b,stroke-width:2px
  classDef worker fill:#06b6d433,stroke:#06b6d4,stroke-width:2px
  classDef store fill:#10b98133,stroke:#10b981,stroke-width:2px
  classDef hero fill:#06b6d433,stroke:#06b6d4,stroke-width:4px,stroke-dasharray:6 3
  class A,B worker
  class S3 store
```

<CardGrid cols={2}>
  <Card icon="✍️" title="Writing" color="purple">
    `NodeOutputWriter.OutputPortWriter` writes rows to the node's output port(s).
  </Card>
  <Card icon="📖" title="Reading" color="cyan">
    `NodeInputReader` reads rows from each connected input port.
  </Card>
  <Card icon="🏷️" title="File names" color="pink">
    Output files are named `output.{portId}.parquet`; input files `input.{portId}.parquet`.
  </Card>
  <Card icon="🗂️" title="Staging" color="green">
    Files are staged in a local cache folder per execution of a node, `<cache-storage-path>/<workflowId>-<nodeId>/<executionFolder>`, before upload to (or after download from) MinIO, the platform's S3-compatible object store. The local folder is flat (`<workflowId>-<nodeId>`, hyphen-joined) so two nodes of the same workflow can run concurrently on one worker without one cleanup deleting another's folder.
  </Card>
</CardGrid>

## Cell content types

Each `DataCell` stores a `name`, the `value` as bytes, and a `contentType` string. The SDK's `DataRowToMapConverter` picks the content type from the Kotlin type a node puts into the `Map<String, Any>`, and converts back on read, so a node author writes plain Kotlin values and never touches an Avro schema.

| Kotlin type | Content type stored in the cell |
|---|---|
| `String` | `application/vnd.continuum.x-string` |
| `Int` | `application/vnd.continuum.x-int` |
| `Long` | `application/vnd.continuum.x-long` |
| `Float` | `application/vnd.continuum.x-float` |
| `Double` | `application/vnd.continuum.x-double` |
| `Boolean` | `application/vnd.continuum.x-boolean` |
| `List<*>`, `Map<*, *>` | `application/json` (serialized with Jackson) |
| SVG DOM document | `image/svg+xml` (`MIME_SVG`) |
| (open-ended) | Any other MIME type a node sets explicitly, e.g. `application/octet-stream` for a binary molecule block |

The type set is open-ended: the six `x-*` tags cover the scalars a table node usually emits, but a cell can carry any MIME type. The cheminformatics nodes use this to store rendered molecule depictions (`image/svg+xml`) and binary molecule blocks (`application/octet-stream`) alongside numeric descriptors in the same row. The workbench's table preview dispatches on the content type — an `image/svg+xml` cell is rendered inline as a picture by the `SvgCellRenderer`, a scalar cell as text.

:::tip[Why this model, not typed columns]
A typed-column Parquet file (one column per field, with a fixed primitive type in the file schema) is faster and more interoperable for tabular data, but it cannot hold a heterogeneous row where one column is a molecule SVG, another is a binary blob and a third is a number. The cell model trades scalar throughput and standard-tool interop for that flexibility and for zero-schema node authoring: a node emits a `Map`, the SDK tags each cell. This is deliberate, not a limitation waiting to be fixed.
:::

## What this means for performance and interop

The cell model is a content-typed document layout laid over Parquet, not a relational columnar one. The trade-offs follow from that:

- **Scalar values are round-tripped through strings.** An `Int` is stored as its decimal text and parsed back on read; a `Double` likewise. There is no native binary encoding of numbers in the file.
- **The column name and content type are repeated in every cell.** A 1-million-row, 10-column table stores each column name and each type tag a million times, so files are larger than a typed-column Parquet of the same data.
- **The file has one `cells` array column, not typed columns.** The API server previews a node's output with DuckDB (`read_parquet`), but DuckDB sees a single `cells` array of records, not a typed table. Predicate pushdown, column pruning and typed reads — the things that make columnar Parquet fast — are not available the way they would be for a typed-column file. Standard tools (Pandas, Polars, Arrow) likewise see the array column, not a typed DataFrame.
- **Nulls are not first-class.** The Avro `value` is required bytes, so a cell stores an empty string rather than a typed null, and the SDK has no nullable-scalar path.

These are known consequences of the model above, not bugs. For the scientific pipelines Continuum is built for — heterogeneous rows with rendered molecule images and binary structures — the flexibility is worth the cost. For a workload that is purely large tabular data and needs columnar speed or standard-tool interop, the cell model is a ceiling, and a node that needs typed columns should declare that in its design.

## Where node outputs are stored

Every file a run writes lives under its **workflow id**: the id returned by `POST /api/v1/workflow` or `POST /api/v1/workflow/partial`, used to look up its run history (`GET /api/v1/workflow-runs/{workflowId}`) and to cancel or terminate it. You use this id for a run everywhere, including when you read its outputs. A [partial run](./partial-runs.md) writes files only for the nodes it executes and keeps the references of earlier runs for the outputs it reuses. The output endpoint follows those references through the partial-run id after checking the caller owns both runs; you can also read the output with its producer run id ([details](./partial-runs.md#reading-the-outputs-of-a-partial-run)).

Below the workflow id and the node id, every **execution** of a node gets its own **execution folder**. An execution is one attempt: the first run, each retry, and each iteration of a [loop](./loops.md). The worker names the folder when the attempt starts: `<yyyyMMdd>T<HHmmssSSS>Z-<uuid v4>`. The first part is the attempt's start time in UTC, to the millisecond, and the second part is a random UUID. For example: `20261203T142501123Z-6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b`. Because the time comes first, the folders of one node sort by start time. The name has no `:`, so it is a plain folder name on every file system and in every S3 key. The UUID keeps two attempts that start in the same millisecond apart.

| What | Location |
|------|----------|
| Output file in object storage | `<bucket-base-path>/<workflowId>/<nodeId>/<executionFolder>/output.<portId>.parquet` |
| Reference the node returns (`PortData.data`, and `nodeToOutputMap` in the run record) | `{remote}<workflowId>/<nodeId>/<executionFolder>/output.<portId>.parquet` |
| Worker scratch folder of one execution | `<cache-storage-path>/<workflowId>-<nodeId>/<executionFolder>` |
| Downloaded input file | `<cache-storage-path>/<workflowId>-<nodeId>/<executionFolder>/input.<portId>.parquet` |
| KNIME node working folder | `<KNIME workflow root folder>/<workflowId>/<nodeId>` |
| Results of the [KNIME Workflow Executor](../feature-nodes/knime.md#where-results-are-kept) | `<results location>/<workflowId>/<nodeId>/<executionFolder>/<file>.knwf` |

`<bucket-base-path>` is `continuum.core.worker.storage.bucket-base-path` (environment variable `CONTINUUM_CACHE_BUCKET_BASE_PATH`, default `workflow-data`). `<cache-storage-path>` is `continuum.core.worker.cache-storage-path` (`CONTINUUM_CACHE_STORAGE_PATH`, default `./.continuum-cache/worker/workflow-data`). The api-server keeps its own read cache in another folder (`CONTINUUM_CACHE_DIRECTORY`, default `./.continuum-cache/api-server/workflow-data`). Never point the two at the same folder: the api-server could serve a file the worker is still writing, and each side's cleanup would delete the other's files.

For example, node `2` of a run with workflow id `3f2c9a1e-…` writes its `data` port to `workflow-data/3f2c9a1e-…/2/20261203T142501123Z-6f1c2a3b-…/output.data.parquet`, and the run record points to `{remote}3f2c9a1e-…/2/20261203T142501123Z-6f1c2a3b-…/output.data.parquet`. All output ports of one execution share its folder.

### One folder per execution, including every loop iteration

The execution folder is **not stable across the run**. The worker mints a fresh folder name — `<timestamp>-<random UUID v4>` — at the start of **every** activity invocation, and the orchestration service invokes the node activity once per execution of the node. That means:

- the **first run** of a node → one folder,
- every **retry** → another folder,
- every **loop iteration** → another folder.

A node inside a loop that runs 10,000 iterations produces **10,000 separate folders** in object storage, each with its own UUID, each holding that iteration's output Parquet. The worker creates the folder with `ExecutionFolderName.of(startedAt, UUID.randomUUID())` at the start of each attempt (`ContinuumNodeActivity`), so the UUID is new every time and no attempt ever overwrites another's files, locally or in object storage.

The run record keeps only the reference to the **last** attempt that ran (the last retry, the last loop iteration); the outputs of every earlier attempt and every earlier loop iteration **stay in the bucket as unreferenced data**. The platform does not delete them and does not offer a view of them yet.

This is what makes the storage growth with attempts and iterations, below, more than a footnote:

- **A retry never overwrites an earlier attempt.** The retried attempt writes into a new folder. The run record points to the folder of the attempt that succeeded. A failed attempt that uploaded nothing leaves no object behind.
- **Each [loop](./loops.md) iteration keeps its own copy.** A node inside a loop writes a new folder every iteration. The run record and the downstream nodes get the output of the last iteration; the outputs of every earlier iteration stay in object storage. A long-running loop is the main driver of storage growth in a run.
- **Nothing in object storage is deleted.** The platform keeps every execution's outputs, so the full history of a run stays in the bucket (the platform does not offer a view of earlier attempts yet). Storage therefore grows with every attempt and every iteration. If you do not need old copies, set a **lifecycle rule** on the bucket to expire them; the platform does not set one for you. The worker only deletes its **local** scratch folder once the attempt is over (and the node and run folders once they are empty) — object-storage copies are never cleaned up by the platform.
- **Downstream nodes read the reference they are given**, never a recomputed path. The [orchestration service](./orchestration-service.md) passes the `{remote}…` reference along unchanged.

The worker refuses to run a node whose workflow id or node id could leave its folder (a path separator, `.` or `..`, a control character, or a node id outside the [node id rule](./api-request-rules.md#node-ids)). That node fails at once, without retries, before any file or object-storage access.

### Scheduled runs

A run started by a schedule gets the workflow id `<scheduleId>-<start time>`, where the start time is the scheduled time in RFC 3339 UTC, for example `8cb9f94b-84f3-44b3-8e38-3e477d5578c4-2026-12-01T16:03:43Z`. That id contains `:`, and its outputs are stored and read under it like any other run's.

The run record keeps the link to its schedule in `scheduleId` until the schedule is deleted; deleting the schedule clears it. See [Schedules, their workflow and their runs](./api-request-rules.md#schedules-their-workflow-and-their-runs).

## Reading an output

The workbench previews a node's table through the API server, by the workflow id of the run you have open:

```http
GET /api/v1/data/{workflowId}/nodes/{nodeId}/outputs/{outputId}?page=0&pageSize=10
x-continuum-user-id: alice
```

The URL names the run, the node and the port, but not the execution folder. The API server finds the file through the reference stored in the run record (`nodeToOutputMap[nodeId][outputId].data`), so you never need to know the folder name. The reference must include the execution folder (`{remote}<producerWorkflowId>/<nodeId>/<executionFolder>/output.<outputId>.parquet`); a malformed or older reference without that folder is not found. The answer is one page of rows (`data`, `currentPage`, `currentPageSize`, `totalPages`, `totalElements`, `hasNext`, `hasPrevious`). On the first read, the API server downloads the Parquet file into its own cache and then reads pages from it.

| Parameter | Rule |
|-----------|------|
| `workflowId` | 1 to 255 of `A-Z a-z 0-9 . _ : -`. The `:` is allowed for scheduled runs. |
| `nodeId`, `outputId` | 1 to 255 of `A-Z a-z 0-9 . _ -`. This check is wider than the [node id rule](./api-request-rules.md#node-ids) so that outputs of runs started before that rule stay readable. |
| all three | Not `.` alone and no `..`, so a path can never leave the storage folder. |
| `page` | 0 or more (default 0). |
| `pageSize` | 1 to 1,000 (default 10). Larger pages would make the preview slow and the response large. |

| Status | When |
|--------|------|
| 200 | One page of rows. |
| 400 | An id breaks the rules above, `page` is negative or `pageSize` is out of range (`application/problem+json`). |
| 404 `Workflow run not found` | The caller does not own a run with this workflow id. Unknown runs and other users' runs give the same answer, so the endpoint does not reveal which runs exist. |
| 404 `Node output not found` | The run is yours, but its record holds no usable reference for this node and port, the producer of a partial-run reference is missing or not yours, or nothing is stored at that reference. The workbench then shows **Output not available**. A [partial run](./partial-runs.md#reading-the-outputs-of-a-partial-run) follows a reused node's producer reference only after verifying that the caller owns the producing run; ordinary runs do not follow references into another run. |

:::note[Development and test stacks: outputs of older builds]
Before this change, workers stored outputs under Temporal's internal run id instead of the workflow id. That covers runs made with platform 0.0.22, with earlier 0.0.23 snapshot builds, and by any worker not yet rebuilt against the 0.0.23 starter. Those outputs are not looked up any more: their previews answer 404 and the workbench shows **Output not available**, while the run and its record stay readable. Nothing is migrated, because the platform has no production deployment yet; this only affects development and test stacks. The old folders stay in object storage as unreferenced data and can be deleted. Rebuild every worker against platform 0.0.23 so that new runs are stored under the workflow id (see [Upgrading to 0.0.23](../deployment/helm-charts.md#upgrade)).
:::

:::tip[Mix and match workers]
Because every node reads and writes the same Parquet/Avro format regardless of which worker or language implements it, nodes written in different feature repos — base analytics, cheminformatics, AI/ML — can be freely wired together in the same workflow graph.
:::
