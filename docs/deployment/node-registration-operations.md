---
sidebar_label: "📡 Operating Node Registration"
sidebar_position: 3
---

# Operating node registration

<Lead>

From 0.0.23 a node is listed in the palette only while its worker keeps announcing it. This page is for whoever runs the platform: what disappears and when, the order to upgrade in, the settings, and how to find out why a node is missing.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="amber">Upgrade warning</Badge>
</Badges>

## What users see

Every node a worker offers is announced to the platform **every 60 seconds**, and each announcement is valid for **180 seconds**. The API server lists a node only while its latest announcement has not expired:

| Where | Behaviour |
|-------|-----------|
| Node palette (the node tree) and node search in the workbench | Only nodes whose announcement is still valid. A category with no such node below it is not shown, so there are no empty folders. |
| The MCP tools that list and search nodes | Same rule as the palette. |
| Anything that looks a node up by its **exact id**: which task queue runs it, its metadata and documentation, starting or validating a workflow, creating a schedule, the MCP metadata and documentation tools | Expiry is ignored. Workflows that use a node keep running and saved workflows keep opening while the node's worker is briefly away. |

So when a worker stops, crashes or is removed, its nodes disappear from the palette within about three minutes, and they come back within one interval of the worker announcing them again. Nothing is deleted from the registry; an expired node is only hidden.

:::info[A palette that is already open does not update itself]
The workbench shows a change after you **Refresh** the palette or reload the page. There is no push.
:::

## Upgrading to 0.0.23

:::warning[Workers on an older starter vanish from the palette]
A worker built on a `continuum-worker-springboot-starter` older than 0.0.23 announces its nodes **once**, at start-up, and without a time to live. The registry stores them, so workflows keep running, but the nodes are **not listed** in the palette, the search or the MCP tools. This also applies to every node already registered, right after the platform upgrade, until its worker runs on the 0.0.23 starter.

The fix is to rebuild the worker against platform 0.0.23 and restart it. (The [Helm charts upgrade notes](./helm-charts.md#upgrade) already require every worker on 0.0.23.)
:::

**Upgrade order: message bridge, then API server, then the workers** (the orchestration service goes with the bridge and the API server). The reason: the bridge is the component that records when a registration expires. A new API server in front of an old bridge hides every node, because an old bridge stores no expiry.

| Situation | What happens |
|-----------|--------------|
| Bridge and API server are on 0.0.23, a worker still on an older starter | That worker's nodes are hidden until it is upgraded. |
| One old and one new replica of the same worker run side by side | The nodes flicker: the old replica's single start-up announcement replaces the stored expiry with none, until a new replica announces again (at most one interval). Finish the rollout and the flicker stops. |
| Bridge, Kafka or the schema registry is down longer than 180 seconds | The nodes expire and leave the palette. They return at the first announcement after the outage, within one interval. A backlog of old announcements that were already expired when the bridge catches up is skipped, so the nodes of a worker that is really gone do not come back. |
| Existing database | The API server and the bridge each add the `expires_at` column on start-up if it is missing (idempotent, no row is lost), so either can start first. Existing rows have no expiry until their worker announces again. |

The built-in **Loop** has no worker: the orchestration service announces it every interval in the same way, so it stays listed for as long as the orchestration service runs.

## Configuration

All settings have working defaults. Spring's relaxed binding means each property can be set as an environment variable by upper-casing it and replacing `.` and `-` with `_` (for example `CONTINUUM_CORE_WORKER_REGISTRATION_INTERVAL_SECONDS`).

**Feature workers** (the starter in every `continuum-feature-*` worker):

| Property | Default | Rule |
|----------|---------|------|
| `continuum.core.worker.registration.interval-seconds` | `60` | Greater than 0. How often every node is announced again. |
| `continuum.core.worker.registration.ttl-seconds` | `180` | Must be greater than the interval, otherwise the worker refuses to start. Keep it at **three intervals or more**, so one lost announcement does not hide the nodes. |
| `continuum.core.worker.registration.jitter-percent` | `10` | 0 to 50. Each wait is shortened by a random share of the interval so replicas do not all announce at the same moment; the wait is never longer than the interval. |

**Orchestration service** (announces the Loop): the same three settings under `continuum.core.orchestration.registration.*`, with the same defaults and rules.

**Message bridge** (limits on the time to live a worker may report):

| Property | Default | Rule |
|----------|---------|------|
| `continuum.core.bridge.registration.min-ttl-seconds` | `30` | At least 1 and not above the maximum, otherwise the bridge refuses to start. |
| `continuum.core.bridge.registration.max-ttl-seconds` | `3600` | A reported time to live outside the range is clamped into it and logged as a warning; the message is never rejected. |

An invalid value stops the service from starting with a message naming the property.

:::tip[Short intervals for a demo or a test]
Shorten both numbers together, for example interval `5` and time to live `15` on the workers, and make sure the bridge minimum is not above the time to live you report (the default minimum is 30, so a 15-second time to live would be raised to 30).
:::

## Clocks and time

The bridge works out the expiry from the **Kafka record timestamp**, not from the worker's own timestamp: `expires_at = min(record time, now) + time to live`. This is why:

- A worker whose clock runs ahead cannot keep its nodes listed longer than the time to live, because a record time in the future is replaced by the bridge's `now`.
- The API server compares `expires_at` with the **database clock**.

Keep the clocks of the nodes that run the bridge, the API server and the database synchronised with NTP. If you want producer clocks out of the picture entirely, create the registration topic with `message.timestamp.type=LogAppendTime`, so the record time is the broker's time.

## Troubleshooting

### A node is missing from the palette, but workflows that use it run

This is the signature of an **expired registration**: lookups by id still work, so the registration exists, but it is past its expiry or never had one. Check in this order:

1. **Is the worker running?** A stopped worker's nodes expire after the time to live.
2. **Is it on the 0.0.23 starter?** A worker on an older starter is stored but never listed. Rebuild and restart it.
3. **Did its announcements reach the bridge?** The worker logs `Feature registration complete. Sent N of M node(s).` after its first round. Later rounds log at `DEBUG`, so raise the log level of the starter or the bridge to see them repeat, or watch the `continuum-core-event-FeatureRegistration` topic (a message per node every interval).
4. **Can the worker reach Kafka and the schema registry?** A failing send is logged as a warning or error and the next round tries again.
5. **Ask the database:**

   ```sql
   SELECT node_id, last_seen_at, expires_at
   FROM node_tree_entries
   WHERE node_id = '<fully qualified node class name>';
   ```

   An `expires_at` in the past means the worker stopped announcing; `NULL` means the last message had no time to live (an old starter).

After a worker restart, wait up to one interval and refresh the palette.

### A node flickers in and out of the palette

Either the time to live is too short for the interval (keep it at three intervals or more), the worker is paused for long stretches (for example by garbage collection or CPU starvation) so announcements arrive late, or an old and a new replica of the worker are running next to each other.

### The Loop is missing

The Loop is announced by the orchestration service, which needs the schema registry (`CONTINUUM_KAFKA_MAIN_SCHEMA_REGISTRY`). A failed start-up registration is retried for about two minutes, and from 0.0.23 the regular announcement every interval also registers it, so a Loop that missed its start-up attempts appears once a later announcement gets through; a restart is no longer needed. See [Operating loops](./loops-operations.md#upgrade).

## Related

- [How nodes get registered, and how they expire](../architecture/node-model.md#how-a-node-ends-up-in-the-registry): the message, the heartbeat and the database column.
- [Helm charts: upgrading](./helm-charts.md#upgrade)
