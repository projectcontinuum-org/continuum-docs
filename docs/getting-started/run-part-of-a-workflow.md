---
sidebar_label: "▶️ Run Part of a Workflow"
sidebar_position: 3
---

# Run part of a workflow in the editor

<Lead>

Hover any node in the workflow editor and click **Play** to run the workflow only up to that node. You can Play it even when its parents have not run yet: the platform runs any required parents without reusable results and reuses valid results from earlier Plays or a saved `.cwf` cache. The editor locks while the run is active, shows each node's live status on the canvas and lets you open a node's output table without leaving the editor.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="pink">Workflow editor</Badge>
</Badges>

Use it to iterate on one node: change its settings, press Play on it, look at the result, repeat. Nothing upstream runs again as long as it is unchanged. Behind the button the editor calls the [partial run](../architecture/partial-runs.md) API, so the same rules apply.

## Play a node

<Steps>

1. **Choose the node to test.** You do not have to Play its parents first. If this editor session has no reusable results for required parents, they run as part of this Play.
2. **Hover or select the node and click ▶.** Play is offered when every input port is connected; a node with no input ports is eligible. The tooltip tells you what will run: *Run up to this node*, *Run this loop*, or, for a node inside a loop, *Run the whole loop (this node is inside a loop)*. The button also appears when the node has keyboard focus.
3. **Watch the canvas.** The editor locks, a run panel appears at the top right and the nodes show their status as the platform reports it.
4. **Read the result.** When the run ends the editor unlocks and the last statuses stay on the canvas.

</Steps>

The run uses the workflow as it is on the canvas, including edits you have not saved. Play does not save those workflow edits. The live status overlay and editor lock are temporary, but reusable results can be saved separately in the `.cwf` file.

The bottom **Run** button still starts the whole workflow as before (a notification with an **Open Viewer** action). That run does not lock the editor and does not provide results for Play; only runs started with Play do.

## What the nodes show

| Node | Meaning |
|------|---------|
| The node you played | Runs; ends `Success`, `Warning` or `Failed`. |
| Required ancestors without a reusable result | Run in dependency order as part of this same partial run. |
| Earlier nodes whose results were reused | Shown as `Success`; they are not executed again. |
| Everything else, such as nodes after the target and unrelated branches | **Not requested**: not part of this run. |

A loop counts as one unit. Playing a node inside a loop, or the loop itself, runs the whole loop, and loop nodes show their iteration status. An upstream loop is reused only when its member results and each required input coming into it are reusable; otherwise the whole loop runs again. See [Loops](../architecture/loops.md).

## When Play reuses a result, and when it refuses

The editor keeps results from Play in memory and can restore reusable results saved in the `.cwf` file. It decides per node whether a result may still be reused. A result is usable only while the node **and everything upstream of it** are unchanged since that result was produced. What counts as a change: the node's settings, retry options, model, ports, parent loop and incoming connections. Moving, selecting or resizing a node does not. This check covers the workflow definition, not changes to external data or a worker's implementation; Reset a node when you want to discard its result and run it again.

When an ancestor has no usable result—for example, it has not run in this editor session, its settings changed, or it did not produce the output a dependent node needs—the editor leaves it out of the cache sent with Play. The platform runs that ancestor and any other required uncached ancestors in dependency order. A consistent reusable cache may be empty or partial; it never includes a cached node whose required upstream results are missing. See [what the platform reuses](../architecture/partial-runs.md#what-runs-what-is-reused) for the full rules.

Before starting, Run and Play refresh the workflow's node definitions. The editor shares these lookups with any refresh already running after open or reload, and waits for them before starting. If the workflow gains a node type that was not included in those lookups while preparation is in progress, the start is refused; retry to prepare the changed workflow:

> **Could not start the workflow. The workflow changed while it was being prepared. Try again.**

For Play, the message begins **Could not start the partial run.** instead. A start can also be refused if a definition cannot be fetched or if Play would need to execute a node type that is not registered. In either case, the editor stays unlocked and shows the reason.

When the workflow file is saved and has no unsaved edits, the editor automatically saves reusable result records with it after a Play finishes or you Reset a node. If you have unsaved workflow edits, the cache is saved with those edits when you next save; the editor does not write your unsaved changes for you. The cache stores references to table outputs rather than table data, and keeps flow-variable values inline. On reopen, the editor ignores entries that no longer match the workflow or whose required upstream results are missing. The live run status and lock are not restored. If no reusable results are available, you can still Play any target: its required parents run as part of that Play. A full **Run** does not provide results for later Play actions.

### Reset

The node's action changes between **Play** and **Reset**. After a node has a run result (`Success`, `Warning` or `Failed`), **Reset** discards that node's result and the results of the nodes downstream of it, from the canvas and from reuse, so the next Play runs them again. It is not offered while a run is active, or on nodes that were not requested or never ran, and it does not mark the file as changed.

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

The node definitions saved in a workflow can drift from the ones the platform currently registers (new settings, changed schema). When you open or reload a workflow, the editor displays it immediately and refreshes definitions in the background:

- after the first render, without waiting for the network;
- before every Run and Play, which wait for the workflow's definition lookups to finish.

If a background lookup fails or times out, the editor keeps the definition saved in the file and shows a warning; it does not block you from working. A lookup can wait in a shared queue before its request starts; the 5-second timeout applies to the request, not the queue wait. Refreshing on its own never marks the workflow as modified and never writes the file. If you later make and save an ordinary workflow edit, the refreshed definitions go with it; a reusable-results cache write also includes them when the workflow is clean.

### The warning banner

If any node in the workflow is not live, a banner above the canvas says, for example, "2 nodes in this workflow are not live".

- **Know more** expands a list with each node's title, id and reason (expired or not registered). It is collapsed by default.
- The **refresh** button checks again without reopening the workflow; the banner disappears once every node is live. If the check itself fails, the banner keeps the previous result and says so.
- Affected nodes show a cloud-off icon in their header; hover it for the reason.

Availability is checked in the background when you open or reload the workflow, again when the set of node types changes, and before every Run and Play. It is separate from refreshing the node definitions.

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
