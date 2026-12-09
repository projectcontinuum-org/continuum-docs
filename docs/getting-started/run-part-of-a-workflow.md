---
sidebar_label: "▶️ Run Part of a Workflow"
sidebar_position: 3
---

# Run part of a workflow in the editor

<Lead>

Hover any node in the workflow editor and click **Play** to run the workflow only up to that node. The editor reuses results it already has for the nodes before it, locks while the run is active, shows each node's live status on the canvas and lets you open a node's output table without leaving the editor.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="pink">Workflow editor</Badge>
</Badges>

Use it to iterate on one node: change its settings, press Play on it, look at the result, repeat. Nothing upstream runs again as long as it is unchanged. Behind the button the editor calls the [partial run](../architecture/partial-runs.md) API, so the same rules apply.

## Play a node

<Steps>

1. **Run the nodes before it once.** The editor reuses results only from runs it started itself in the editor you have open. On a freshly opened workflow, press **Play** on the first node, then on the next, and so on. A node without incoming connections can be played straight away.
2. **Hover or select the node and click ▶.** The tooltip tells you what will run: *Run up to this node*, *Run this loop*, or, for a node inside a loop, *Run the whole loop (this node is inside a loop)*. The button also appears when the node has keyboard focus.
3. **Watch the canvas.** The editor locks, a run panel appears at the top right and the nodes show their status as the platform reports it.
4. **Read the result.** When the run ends the editor unlocks and the last statuses stay on the canvas.

</Steps>

The run uses the workflow as it is on the canvas, including edits you have not saved. Playing does not save the file and adds no run data to it: statuses, outputs and the lock are never written to the `.cwf` file.

The bottom **Run** button still starts the whole workflow as before (a notification with an **Open Viewer** action). That run does not lock the editor and does not provide results for Play; only runs started with Play do.

## What the nodes show

| Node | Meaning |
|------|---------|
| The node you played | Runs; ends `Success`, `Warning` or `Failed`. |
| Earlier nodes whose results were reused | Shown as `Success`; they are not executed again. |
| Everything else, such as nodes after the target and unrelated branches | **Not requested**: not part of this run. |

A loop counts as one unit. Playing a node inside a loop, or the loop itself, runs the whole loop once, and loop nodes show their iteration status. See [Loops](../architecture/loops.md).

## When Play reuses a result, and when it refuses

The editor keeps the results of your Play runs in memory and decides per node whether a result may still be reused. A result is usable only while the node **and everything upstream of it** are unchanged since that result was produced. What counts as a change: the node's settings, retry options, model, ports, parent loop and incoming connections. Moving, selecting or resizing a node does not.

If an earlier node has no usable result, Play sends nothing and shows a notification naming the first node to run, for example *Cannot run up to 'Filter' (#4): no results for 'Load table' (#1) yet. Play the earlier nodes first, starting with 'Load table' (#1).* The reasons are a node you edited since its last run, a node that never ran, a failed run, or a result that lacks an output the next node needs. This is deliberate: the editor never silently reuses output computed from settings you have since changed.

If the platform itself rejects the start, the editor stays unlocked and shows the reason (*Could not start the partial run. …*).

Results live only in the open editor. Reloading or reopening the workflow drops them, so the first Play on a node that has predecessors needs those predecessors played again.

### Reset

After a run ends, a **Reset** button appears next to Play on every node that executed or failed. Reset discards that node's result and the results of the nodes downstream of it, from the canvas and from reuse, so the next Play runs them again. It is not offered while a run is active, or on nodes that were not requested or never ran, and it does not mark the file as changed.

## The editor lock

While a Play run is active the editor is read-only, so the graph cannot change under the run:

- You cannot move, add, connect, delete, cut, paste, undo or redo nodes, collapse or resize loops, or start another Play or Run. Copy still works.
- A node's settings open read-only, with a notice that the editor is locked.
- Hovering the Play buttons shows *Editor is locked while a run is active*.

The run panel shows the run status and these controls:

| Control | When | What it does |
|---------|------|--------------|
| **Stop** | The run is active and no stop is pending | Asks the platform to cancel the run. If the request fails, the editor shows the reason, stays locked and Stop is available again. |
| **Terminate** | After Stop, while the run reports *Cancelling* | Ends the run immediately instead of waiting for running nodes to finish. |
| **Status unknown - unlock** | Only when the final status has not arrived | Unlocks the editor without stopping the run. |

The editor unlocks by itself when the run reaches a final status: completed, failed, cancelled or terminated. Live status arrives over the platform's MQTT channel. If it goes quiet, the editor reads the run's status from the API instead. If even that cannot confirm the end (about two and a half minutes), it warns that the statuses may be out of date, keeps checking, and offers **Status unknown - unlock**. Unlocking never stops the run; it only frees the editor, and that run's result is not kept for reuse.

Closing or reloading the editor tab does not stop a run. Open it again from the run history in the viewer.

## Preview a node's output

A node that has an output from the last Play run shows a **View outputs** icon; the same **View outputs** entry is in its context menu. Both open the output table. The icon appears only on nodes that have an output, and it works while the editor is locked and after it unlocks. Double-clicking a node still opens its settings.

Outputs of reused nodes can be previewed too. The platform reads them through the partial run's id because both runs belong to you; see [Reading the outputs of a partial run](../architecture/partial-runs.md#reading-the-outputs-of-a-partial-run).

## Nodes that are not live

A node can stop being available while a workflow that uses it is open: its worker is stopped or restarting (the node is **expired**), or it was never registered (**not registered**). The editor checks this and tells you.

### Fresh node definitions

The node definitions saved in a workflow can drift from the ones the platform currently registers (new settings, changed schema). The editor refreshes them from the node registry:

- when you open or reload a workflow, and when you open a node's settings;
- before every Run and Play.

When opening or reloading, each lookup waits at most 5 seconds. If a lookup fails or times out, the editor keeps the definition saved in the file and shows a warning; it does not block you from working. Refreshing on its own never marks the workflow as modified and never writes the file. The refreshed definitions are saved with your next ordinary edit or save, and with the run cache that a Run or Play writes.

### The warning banner

If any node in the workflow is not live, a banner above the canvas says, for example, "2 nodes in this workflow are not live".

- **Know more** expands a list with each node's title, id and reason (expired or not registered). It is collapsed by default.
- The **refresh** button checks again without reopening the workflow; the banner disappears once every node is live. If the check itself fails, the banner keeps the previous result and says so.
- Affected nodes show a cloud-off icon in their header; hover it for the reason.

The check runs when you open or reload the workflow, again when the set of node types changes, and before every Run and Play.

### When Run and Play are refused

The platform looks up the worker of every node type it is about to run. For a node type that is not registered at all, it would keep retrying that lookup (up to 500 times) and the run would hang. The editor therefore refuses to start in these cases:

| Situation | Full **Run** | **Play** |
|-----------|--------------|----------|
| A node type in the workflow is not registered | Refused | Refused only if that node is among the nodes the Play would execute. Nodes whose results are reused, or that are outside the Play, do not block it. |
| A node is expired (registered, worker away) | Allowed | Allowed |
| The API server cannot be reached to look up definitions (network error, server error, timeout) | Refused | Refused |
| The server rejects a lookup (other client error, such as HTTP 403) | Refused, naming the status | Refused, naming the status |

Expired nodes are never blocked; the banner is a warning only. A refused start shows a message naming the node(s) and, for a missing registration, asks you to register them again before retrying. Nothing is started when a start is refused.

### Node header layout

Icons that come and go sit at the left of a node's header: the not-live icon, the status and the hover Play/outputs actions. The permanent controls stay at the right edge. On a loop node the collapse button sits immediately left of **Settings**.

## Related

- [Node checks against the registry](../architecture/orchestration-service.md#checking-a-node-against-the-registry): the two API endpoints behind this

- [Partial runs](../architecture/partial-runs.md): the API, validation rules and what is reused
- [Loops: how they run](../architecture/loops.md)
- [Loop node](../feature-nodes/loop.md)
