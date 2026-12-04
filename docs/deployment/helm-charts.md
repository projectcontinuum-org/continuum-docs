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
- **There is no mixed-version mode.** Every node exports default flow variables from 0.0.23 on (`restNode_3.executionStatus`, `.durationMs`, ...), so every workflow carries the `$variable` key. A worker older than 0.0.23 tries to download that key from S3 and fails every node that has an upstream node.
- **A worker that is not on the 0.0.23 starter disappears from the node palette.** Nodes are now listed only while their worker keeps announcing them (every 60 seconds, valid for 180). An older worker announces once and is stored but never listed, so its nodes vanish from the palette, the search and the MCP tools, although workflows that use them keep running. Upgrade `continuum-platform` (the message bridge before the API server) and every worker; see [Operating node registration](./node-registration-operations.md#upgrading-to-0023).
- **Deploy the API server and the message bridge together, from the same build.** Run records no longer keep a Temporal run id. A message bridge or API server built from an earlier, unreleased 0.0.23 snapshot still uses the `workflow_runs.run_id` column, which the new API server drops when it starts, so do not run such pods next to the new ones. 0.0.22 pods never had the column and are not affected. This only concerns development and test stacks that ran those snapshots.
- **Rebuild every worker against the 0.0.23 starter.** Node outputs are now stored under the run's workflow id (see [Data Format](../architecture/data-format.md#where-node-outputs-are-stored)). A worker on an older starter keeps storing them elsewhere, and their previews show **Output not available**. On development and test stacks, outputs of runs made before the upgrade no longer open either; nothing is migrated.
- **Upgrade the API server and the workbench together with, or before, the workers.** A 0.0.23 worker stores each node execution in its own folder (see [Data Format](../architecture/data-format.md#where-node-outputs-are-stored)). An API server or workbench from an earlier 0.0.23 build cannot read those references, so their previews answer 404 or show **Output not available** until both are upgraded. The new API server still reads outputs stored by earlier 0.0.23 builds.
- **Object storage keeps one copy per attempt and loop iteration.** Nothing in the platform deletes node outputs, so the bucket grows with every attempt. If you do not need the old copies, you can add a lifecycle rule on the bucket under the bucket base path.
- **Node ids in hand-written workflows must be 1 to 64 letters, digits or underscores.** Starting a workflow or creating a schedule with any other node id is now a 400. Workbench workflows use numeric ids and are unaffected. See [Ids and request rules](../architecture/api-request-rules.md#node-ids).

Details: [platform 0.0.23 upgrade notes](https://github.com/projectcontinuum-org/continuum-platform-core/blob/main/release_notes/RELEASE_NOTES_v0.0.23.md#upgrade-notes).
:::
