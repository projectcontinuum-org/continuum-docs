---
sidebar_label: "📦 Data Format"
sidebar_position: 4
---

# Data Format

<Lead>

All data passed between workflow nodes is **Apache Parquet** (Snappy-compressed, Avro schema `DataRow`) — not JSON. This keeps data columnar, compressed, and query-ready from the moment it leaves a node.

</Lead>

<Badges>
  <Badge color="green">Apache Parquet</Badge>
  <Badge color="amber">Snappy</Badge>
  <Badge color="purple">Avro schema DataRow</Badge>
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
    Files are staged in a local cache folder per run and node, `<cache-storage-path>/<workflowId>/<nodeId>`, before upload to (or after download from) MinIO, the platform's S3-compatible object store.
  </Card>
</CardGrid>

## Where node outputs are stored

Every file of a run lives under the run's **workflow id**: the id that `POST /api/v1/workflow` returns, that the run history (`GET /api/v1/workflow-runs/{workflowId}`) is keyed by, and that cancel and terminate take. You use this one id for a run everywhere, including when you read its outputs.

| What | Location |
|------|----------|
| Output file in object storage | `<bucket-base-path>/<workflowId>/<nodeId>/output.<portId>.parquet` |
| Reference the node returns (`PortData.data`, and `nodeToOutputMap` in the run record) | `{remote}<workflowId>/<nodeId>/output.<portId>.parquet` |
| Worker scratch folder of a node | `<cache-storage-path>/<workflowId>/<nodeId>` |
| Downloaded input file | `<cache-storage-path>/<workflowId>/<nodeId>/input.<portId>.parquet` |
| KNIME node working folder | `<KNIME workflow root folder>/<workflowId>/<nodeId>` |

`<bucket-base-path>` is `continuum.core.worker.storage.bucket-base-path` (environment variable `CONTINUUM_CACHE_BUCKET_BASE_PATH`, default `workflow-data`). `<cache-storage-path>` is `continuum.core.worker.cache-storage-path` (`CONTINUUM_CACHE_STORAGE_PATH`, default `./.continuum-cache/worker/workflow-data`). The api-server keeps its own read cache in another folder (`CONTINUUM_CACHE_DIRECTORY`, default `./.continuum-cache/api-server/workflow-data`). Never point the two at the same folder: the api-server could serve a file the worker is still writing, and each side's cleanup would delete the other's files.

For example, node `2` of a run with workflow id `3f2c9a1e-…` writes its `data` port to `workflow-data/3f2c9a1e-…/2/output.data.parquet`, and the run record points to `{remote}3f2c9a1e-…/2/output.data.parquet`.

The location depends only on the workflow id, the node id and the port, so:

- **A retried node attempt writes to the same file** and replaces the earlier one, instead of leaving a second copy.
- **A node inside a [loop](./loops.md) writes to the same file every iteration**, so the stored output is the one of the last iteration.
- **Downstream nodes read the reference they are given**, never a recomputed path. The [orchestration service](./orchestration-service.md) passes the `{remote}…` reference along unchanged.

The worker refuses to run a node whose workflow id or node id could leave its folder (a path separator, `.` or `..`, a control character, or a node id outside the [node id rule](./api-request-rules.md#node-ids)). That node fails at once, without retries, before any file or object-storage access.

### Scheduled runs

A run started by a schedule gets the workflow id `<scheduleId>-<start time>`, where the start time is the scheduled time in RFC 3339 UTC, for example `8cb9f94b-84f3-44b3-8e38-3e477d5578c4-2026-12-01T16:03:43Z`. That id contains `:`, and its outputs are stored and read under it like any other run's.

## Reading an output

The workbench previews a node's table through the API server, by the workflow id of the run you have open:

```http
GET /api/v1/data/{workflowId}/nodes/{nodeId}/outputs/{outputId}?page=0&pageSize=10
x-continuum-user-id: alice
```

The three path ids are the parts of the stored reference `{remote}<workflowId>/<nodeId>/output.<outputId>.parquet`. The answer is one page of rows (`data`, `currentPage`, `currentPageSize`, `totalPages`, `totalElements`, `hasNext`, `hasPrevious`). On the first read, the API server downloads the Parquet file into its own cache and then reads pages from it.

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
| 404 `Node output not found` | The run is yours, but nothing is stored for this node and port under its workflow id. The workbench then shows **Output not available**. |

:::note[Development and test stacks: outputs of older builds]
Before this change, workers stored outputs under Temporal's internal run id instead of the workflow id. That covers runs made with platform 0.0.22, with earlier 0.0.23 snapshot builds, and by any worker not yet rebuilt against the 0.0.23 starter. Those outputs are not looked up any more: their previews answer 404 and the workbench shows **Output not available**, while the run and its record stay readable. Nothing is migrated, because the platform has no production deployment yet; this only affects development and test stacks. The old folders stay in object storage as unreferenced data and can be deleted. Rebuild every worker against platform 0.0.23 so that new runs are stored under the workflow id (see [Upgrading to 0.0.23](../deployment/helm-charts.md#upgrade)).
:::

:::tip[Mix and match workers]
Because every node reads and writes the same Parquet/Avro format regardless of which worker or language implements it, nodes written in different feature repos — base analytics, cheminformatics, AI/ML — can be freely wired together in the same workflow graph.
:::
