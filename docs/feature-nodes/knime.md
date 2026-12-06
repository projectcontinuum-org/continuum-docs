---
sidebar_label: "🔶 KNIME"
sidebar_position: 4
description: "continuum-feature-knime runs KNIME workflows (.knwf) on Continuum."
---

# KNIME Nodes

<Badges>
  <Badge color="amber">🚧 Node reference coming soon</Badge>
  <Badge color="purple">.knwf workflows</Badge>
</Badges>

[`continuum-feature-knime`](https://github.com/projectcontinuum-org/continuum-feature-knime) provides Continuum workflow executors for KNIME workflows (`.knwf` files), bridging KNIME's compatibility layer (`continuum-knime-base` in `continuum-platform-core`) with Continuum's execution model.

:::note
This worker doesn't yet have a published node reference — check the [repository](https://github.com/projectcontinuum-org/continuum-feature-knime) directly for current capabilities.
:::

## Where results are kept

The **KNIME Workflow Executor** node copies the `.knwf` it ran to the worker's results location, `knime.results.output` (environment variable `KNIME_RESULTS_OUTPUT`, default `<tmpdir>/knime-results`). Since `continuum-feature-knime` 0.0.4 (built against platform 0.0.23), each execution gets its own folder there, so two runs of the same workflow no longer overwrite each other's result:

```text
<results location>/<workflowId>/<nodeId>/<executionFolder>/<file>.knwf
```

`<executionFolder>` is the same per-attempt folder name the platform uses for node outputs (see [Data Format](../architecture/data-format.md#where-node-outputs-are-stored)), so a retry or a loop iteration gets a new folder. The node's `destinationPath` output holds the full path, so read the result from there rather than from a fixed path.

- The node never deletes results folders. One folder per execution builds up under the results location, so clean up old folders yourself, for example on a schedule.
- A relative results location (for example `KNIME_RESULTS_OUTPUT=results`) is resolved against the worker's working directory.
- A results folder that would end up outside the results location fails the node without a retry.
- KNIME's temporary working folder for an execution is `<tmpdir>/knime_workspace_<executionFolder>`. It is deleted after the execution, whether it succeeded or failed.

## Scheduled workflows

The KNIME scheduler turns a KNIME schedule into a platform schedule whose workflow has a single **KNIME Workflow Executor** node. That workflow is a normal Continuum workflow: it carries the [format `version`](../architecture/api-request-rules.md#workflow-format-version) (the newest supported one) and no `id`, and its one node has the fixed id **`knime_executor`**. The KNIME workflow itself is identified by the location in the node's `workflowLocation` property, not by the node id.

The node id is fixed because the platform only accepts node ids of 1 to 64 letters, digits or underscores (see [node ids](../architecture/api-request-rules.md#node-ids)), and the KNIME workflow's UUID contains dashes. As the node id is part of the results path, a scheduled run keeps its result in:

```text
<results location>/<workflowId>/knime_executor/<executionFolder>/<file>.knwf
```

Here `<workflowId>` is the id of the scheduled run (`<scheduleId>-<scheduled start time>`). Read the result from the node's `destinationPath` output rather than building this path.

**Runs in the Workflow Runs tree.** The scheduler sends the KNIME schedule's name both as the platform schedule's `name` and as the name of its workflow. The runs it starts carry the schedule's id, so the **Workflow Runs** tree shows them in a group captioned with that schedule's name (under a workflow of the same name), not under **(manual / deleted schedules)**. If you delete the schedule, its earlier runs move to **(manual / deleted schedules)**. See [Schedules, their workflow and their runs](../architecture/api-request-rules.md#schedules-their-workflow-and-their-runs).

:::warning[Old KNIME schedules stop working]
Schedules created before `continuum-feature-knime` 0.0.4 hold a workflow without `version` and with the UUID as node id. They cannot be used any more: delete them and create them again. See [Upgrading to 0.0.23](../deployment/helm-charts.md#upgrade).
:::
