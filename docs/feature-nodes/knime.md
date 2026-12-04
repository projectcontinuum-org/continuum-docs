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
