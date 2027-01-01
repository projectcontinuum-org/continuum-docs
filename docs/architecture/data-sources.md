---
sidebar_label: "📥 Data Sources"
sidebar_position: 10
---

# Data sources

<Lead>

Continuum has no file, SQL or S3 reader nodes yet. This page explains why: the platform's shared-worker architecture forces a design decision about what "local" means for a running workflow, and that decision has not been promoted to the node SDK. The gap is a deliberate open design question, not a missing feature that was forgotten.

</Lead>

<Badges>
  <Badge color="amber">Design direction — NOT VERIFIED</Badge>
  <Badge color="cyan">Platform 0.0.23</Badge>
</Badges>

## The shared-worker invariant

Workers are a **shared, multi-tenant compute substrate**: a worker registers its nodes against one Temporal task queue keyed by **node id**, and the api-server routes any workflow that uses a node to whatever worker last registered it, regardless of who owns the run (see [Trust and tenancy](./trust-and-tenancy.md#the-shared-worker-pool)).

This has a direct consequence for any node that reads a file: **"local" cannot mean "the worker's disk."** A worker is shared across teams, so it cannot assume a path like `/data/sdf/teamA/` is mounted on it, and it must not assume the same path means the same thing on every worker in the pool. A file a user owns must live in a **shared, addressable, owner-namespaced store** that any worker the run lands on can reach.

## What the platform already does internally

The platform has already answered this question for its own data, just not for user-supplied sources:

- **Node-to-node data uses a two-tier storage layout.** Each node execution gets a local scratch folder for staging (`<cache-storage-path>/<workflowId>-<nodeId>/<executionFolder>`, on the worker's ephemeral disk) and an object-storage key for the shared, durable copy (`<workflowId>/<nodeId>/<executionFolder>/output.<portId>.parquet`, in MinIO/S3). The two shapes are deliberately different — local is flat, remote is nested — because the local disk is scratch only and the object store is the real data plane. See [Data format](./data-format.md) and `NodeRunStorageLayout.kt`.
- **A URI-scheme source dispatch already exists, internally.** The KNIME workflow executor accepts a workflow location as a local path, an `s3://` URI, or an `http(s)://` URL, and resolves it accordingly (the scheduler downloads the `.knwf` from S3 or HTTP before execution). This is the same shape a general file source would need, but it lives inside the KNIME feature, not in the node SDK.

Both are internal only. Neither has been promoted to the node SDK as a first-class `Source` abstraction that reader nodes can build on.

## The open decision

:::info[Design direction — NOT VERIFIED]
The gating choice is what the shared data plane for user-supplied files should be:

1. **Object storage only.** Every user file source is a URI (`s3://bucket/key`, `http(s)://`), addressed through the object store the platform already runs, with credentials from the credentials server and a namespace bound to the owner. This is the cleanest and most distributed option; the cost is that a single user on a laptop must upload a file to S3/MinIO before a workflow can read it.
2. **Object storage plus operator-declared shared volumes.** An operator may mount a shared volume (e.g. NFS) into every worker of a pool and address it as `file://` with a namespace prefix. More convenient for on-prem sites with existing shared filesystems; the cost is that the platform must model "pools" and "mounts" as first-class, and a worker is no longer fully fungible within a pool unless the mount is identical on every replica.

Until this is settled, a naive "File Reader node" that takes a bare local path would smuggle in a wrong "local = worker disk" assumption and break the shared-worker invariant. So reader nodes (SDF, CSV, SQL, S3) are gated on this design decision, not on coding effort.
:::

## Why this matters

Once the decision is made and a `Source` abstraction sits in the node SDK, the reader nodes fall out of it: an SDF or CSV reader becomes a thin parser over `Source.open()`, inheriting the shared-data-plane semantics (addressable, owner-namespaced, content-addressed for partial-run reuse) for free. Until then, every reader built against a wrong "local" assumption would be a re-do.

This page records the constraint so the absence of reader nodes is understood as a consequence of the architecture, not an oversight. The design direction above is **NOT VERIFIED** against any committed plan; it describes the shape the existing code points toward.
