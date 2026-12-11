---
sidebar_label: "Helm Charts"
sidebar_class_name: sidebar-icon-helm
sidebar_position: 1
---

# Helm Charts

[`continuum-charts`](https://github.com/projectcontinuum-org/continuum-charts) publishes three Helm charts for deploying Continuum on Kubernetes, served as a standard Helm chart repository via GitHub Pages.

<Badges>
  <Badge color="blue">Kubernetes</Badge>
  <Badge color="purple">3 charts</Badge>
  <Badge color="green">GitHub Pages Helm repo</Badge>
</Badges>

| Chart | Description | Required |
|-------|-------------|----------|
| `continuum-infra` | Core infrastructure — PostgreSQL, Temporal, Kafka, Schema Registry, Redpanda Console, Mosquitto, MinIO | Yes |
| `continuum-platform` | Application services — API Server, Orchestration Service, Message Bridge, Workbench | Yes |
| `continuum-sso` | Optional Single Sign-On — OAuth2 Proxy with Keycloak OIDC | No |

Feature workers (`continuum-feature-base`, `continuum-feature-cheminformatics`, `continuum-feature-ai`, `continuum-feature-knime`) are **not** part of this chart repo — each lives in its own repo with its own standalone chart, installable as an independent release into the same namespace.

New to Continuum and just want to try it on your own computer? Use the [minikube quick start](../getting-started/minikube-quickstart.md) instead.

## Add the repository

```bash
helm repo add continuum https://projectcontinuum-org.github.io/continuum-charts
helm repo update
helm search repo continuum
```

## Install

```bash
# Prerequisites: Kubernetes v1.26+, Helm v3.12+, kubectl configured

helm install continuum-infra continuum/continuum-infra \
  -n continuum --create-namespace \
  --wait --timeout 15m

helm install continuum-platform continuum/continuum-platform \
  -n continuum \
  --wait --timeout 10m
```

Want to try it in under 5 minutes with Minikube, configure external databases/S3, set up SSO, or troubleshoot an install? The [`continuum-charts` README](https://github.com/projectcontinuum-org/continuum-charts) has a full walkthrough — Minikube quick-launch, dev-vs-prod Temporal backend options, customization recipes, and a troubleshooting section.

## Upgrade

```bash
helm repo update
helm upgrade continuum-infra continuum/continuum-infra -n continuum --wait --timeout 15m
helm upgrade continuum-platform continuum/continuum-platform -n continuum --wait --timeout 10m
```

Feature workers are versioned with the platform they were built against (`continuumPlatformVersion`). Upgrade them **before, or together with,** `continuum-platform`. Read the upgrade notes of every platform release you skip.

:::warning Upgrading to platform 0.0.23
- **Rebuild and upgrade every feature worker to 0.0.23 first.** A worker built against platform 0.0.22 or older fails every node against a 0.0.23 orchestration service.
- **Java node authors: `NodeData` has 18 positional arguments.** A Java node that builds `NodeData` with the 15-argument constructor no longer compiles; add `null` for `iterationCount` and `maxIterations` before `retryOptions`, and `null` for `collapsed` at the end. Kotlin code with named arguments is unaffected. See [Migrating a feature repository to 0.0.23](../ecosystem/gradle-plugin.md#migrating-a-feature-repository-to-0023).
- **There is no mixed-version mode.** Every node exports default flow variables from 0.0.23 on (`restNode_3.executionStatus`, `.durationMs`, ...), so every workflow carries the `$variable` key. A worker older than 0.0.23 tries to download that key from S3 and fails every node that has an upstream node.
- **A worker that is not on the 0.0.23 starter disappears from the node palette.** Nodes are now listed only while their worker keeps announcing them (every 60 seconds, valid for 180). An older worker announces once and is stored but never listed, so its nodes vanish from the palette, the search and the MCP tools, although workflows that use them keep running. Upgrade `continuum-platform` (the message bridge before the API server) and every worker; see [Operating node registration](./node-registration-operations.md#upgrading-to-0023).
- **Deploy the API server and the message bridge together, from the same build.** Run records no longer keep a Temporal run id. A message bridge or API server built from an earlier, unreleased 0.0.23 snapshot still uses the `workflow_runs.run_id` column, which the new API server drops when it starts, so do not run such pods next to the new ones. 0.0.22 pods never had the column and are not affected. This only concerns development and test stacks that ran those snapshots.
- **Rebuild every worker against the 0.0.23 starter.** Node outputs are now stored under the run's workflow id (see [Data Format](../architecture/data-format.md#where-node-outputs-are-stored)). A worker on an older starter keeps storing them elsewhere, and their previews show **Output not available**. On development and test stacks, outputs of runs made before the upgrade no longer open either; nothing is migrated.
- **Upgrade the API server and the workbench together with, or before, the workers.** A 0.0.23 worker stores each node execution in its own folder (see [Data Format](../architecture/data-format.md#where-node-outputs-are-stored)). An API server or workbench from an earlier 0.0.23 build cannot read those references, so their previews answer 404 or show **Output not available** until both are upgraded. The new API server still reads outputs stored by earlier 0.0.23 builds.
- **Object storage keeps one copy per attempt and loop iteration.** Nothing in the platform deletes node outputs, so the bucket grows with every attempt. If you do not need the old copies, you can add a lifecycle rule on the bucket under the bucket base path.
- **Node ids in hand-written workflows must be 1 to 64 letters, digits or underscores.** Starting a workflow or creating a schedule with any other node id is now a 400. Workbench workflows use numeric ids and are unaffected. See [Ids and request rules](../architecture/api-request-rules.md#node-ids).
- **Workflows now carry a required format `version` and no `id`.** A request without `version` is a 400, and so is a version outside the supported range (1 to 1 in 0.0.23). Run snapshots and schedules that were stored before the upgrade have no `version` and can no longer be read. On development and test stacks, **delete the old schedules** (through the API, or clear the `workflow_schedules` table together with the Temporal schedules) and **clear the old runs** (`workflow_runs`), then create the schedules again with the new workbench. Nothing is migrated, because the platform has no production deployment yet. Saved `.cwf` files need `"version": 1` and no top-level `"id"`; the workbench writes `version` and drops `id` on the next save. Upgrade the workbench and the API server together, because an older API server requires `id` and refuses a `version`-only body. See [Workflow format version](../architecture/api-request-rules.md#workflow-format-version).
- **Schedules and runs stored under the old `<workflow path>/<label>.schedule` name are no longer recognised.** An earlier workbench stored that string as a schedule's `name` and as its workflow name, so the runs of such a schedule carry it as their workflow. A schedule's `name` is now a free label, its workflow is `continuumWorkflowModel.name` (the real workflow path), and the workbench groups runs by the `scheduleId` on each run. Old schedules are not listed under their workflow, and their old runs show up as a workflow of their own. Nothing is migrated: on development and test stacks, delete the old schedules and clear the old runs (the earlier bullet already covers the schedules), then create the schedules again with the new workbench. Runs of a schedule that you delete later show under **(manual / deleted schedules)**. See [Schedules, their workflow and their runs](../architecture/api-request-rules.md#schedules-their-workflow-and-their-runs).
- **Scheduled KNIME workflows change their node id** (`continuum-feature-knime` 0.0.4). The scheduler's single node is now `knime_executor` instead of the KNIME workflow's UUID, which the node id rule refused. Schedules created by an older scheduler have to be deleted and created again, and a scheduled run now keeps its results in `<results location>/<workflowId>/knime_executor/<executionFolder>/` (see [KNIME: scheduled workflows](../feature-nodes/knime.md#scheduled-workflows)).
- **Platform images now run on Java 25.** The platform services are built on Spring Boot 4.2 with the `eclipse-temurin:25-jre` base image. That image has no `curl` or `wget`. The chart's probes use `httpGet` on `/actuator/health`, so they are unaffected. If you wrote your own container healthcheck with `curl` (for example in Docker Compose), use a probe that needs no extra tools, such as `bash -c "exec 3<>/dev/tcp/127.0.0.1/8080 && printf 'GET /actuator/health HTTP/1.0\r\n\r\n' >&3 && grep -q 'HTTP/1.[01] 200' <&3"`.
- **Forwarded-header environment variable renamed.** The API server and the credentials server now read `server.request.header.forwarded.strategy` (`framework`) and `server.request.header.forwarded.use-prefix` (`true`). If you override the old setting with `SERVER_FORWARDHEADERSSTRATEGY`, switch to `SERVER_REQUEST_HEADER_FORWARDED_STRATEGY` and also set `SERVER_REQUEST_HEADER_FORWARDED_USEPREFIX=true`; without the prefix setting, redirects such as `/credentials-manager/ui/` lose the gateway prefix. The old name is deprecated by Spring Boot 4.2.0, not removed, but it no longer carries the prefix setting.
- **Kotlin Script node (`continuum-feature-base` 0.0.10).** The node now compiles a script once and reuses it for all rows; scripts that used `bindings` or other JSR-223 features must be rewritten. See [Kotlin Script](../feature-nodes/base-analytics.md#kotlin-script).
- **KNIME worker image.** `continuum-feature-knime` 0.0.4 is built on the KNIME base image `r-5.12.0-114-jre25-1`, which carries a Java 25 JRE for the worker (KNIME still starts with its own JRE). The base image has to be published before the worker image is built.
- **Release order:** `continuum-platform-core` 0.0.23, then the workbench, then `continuum-feature-base`, `continuum-feature-cheminformatics` and `continuum-feature-knime`, then the `continuum-feature-ai` worker base image (`0.0.3`), then `continuum-feature-ai`, then `continuum-feature-template`.

Details: [platform 0.0.23 upgrade notes](https://github.com/projectcontinuum-org/continuum-platform-core/blob/main/release_notes/RELEASE_NOTES_v0.0.23.md#upgrade-notes).
:::
