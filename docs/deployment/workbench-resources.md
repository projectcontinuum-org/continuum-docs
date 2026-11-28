---
sidebar_label: "🖥️ Workbench Pods"
sidebar_position: 3
---

# Workbench pods and resources

<Lead>

How much memory a workbench pod gets by default, why the default went up, how to change the resources of a workbench that already exists, and what the Kotlin language support needs.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
</Badges>

## Default memory

A workbench created without a `resources` object (and the management UI's **Small** preset) now gets **memory request 2Gi and limit 4Gi**. It was 512Mi / 1Gi. The reason is the Kotlin language server behind the Kotlin Script node's editor: the server uses about 0.5 GB resident after start and up to about 0.9 GB while analysing, and the rest of the pod (editor, terminals, other extensions) needs room beside it.

| Management UI preset | Memory request / limit | Before |
|----------------------|------------------------|--------|
| Small (default) | 2Gi / 4Gi | 512Mi / 1Gi |
| Medium | 4Gi / 8Gi | – |
| Large | 8Gi / 16Gi | – |
| XL | 16Gi / 32Gi | – |

CPU and storage per preset are unchanged. `32Gi` is now one of the memory options. The Helm chart sets no workbench-pod memory of its own, so a fresh install uses these defaults.

:::warning Small clusters
A workbench created with the default needs a node with **2Gi of allocatable memory free**, more than before. Check your node capacity before you upgrade.
:::

## Existing workbenches

An existing workbench keeps the values stored when it was created (often 512Mi / 1Gi). Two ways to give it the new headroom:

- Recreate it.
- Update it through the API with a `resources` object; the management UI has no screen for this:

```bash
curl -X PUT "$CLUSTER_MANAGER/api/v1/workbench/<instanceName>" \
  -H "Content-Type: application/json" \
  -d '{"resources": {"memoryRequest": "2Gi", "memoryLimit": "4Gi"}}'
```

A `resources` object whose CPU or memory **request is larger than its limit** is rejected with `400`, and the message names both fields. This also applies after the object is merged with the defaults: sending only `{"memoryLimit": "1Gi"}` fails, because the default request of 2Gi is then above the limit.

## What the Kotlin language support needs

| | |
|---|---|
| Memory of the server | About 0.5 GB resident just after start and 0.85 to 0.95 GB while analysing (measured with the seeded 512 MB heap). |
| How many servers | One. The Kotlin Script dialog is a normal editor served by the `fwcd.kotlin` extension, so the dialog and any open `.kt` file share the same server. It starts when the first Kotlin editor opens. |
| Workspace | The dialog writes temporary files under `.continuum-scripts` in the opened workspace folder, so the workspace must be writable and trusted. Without a folder, or in an untrusted workspace, the dialog uses a plain editor. |
| Image | A Java 21 runtime (Temurin), the server and the pinned `fwcd.kotlin` extension are bundled. No network is needed at runtime. |

The extension's settings, including the server's Java options, are seeded into the workbench's user settings at start (`kotlin.java.opts`, with a 512 MB heap by default). You can change them in the workbench settings; the paths to the bundled server and runtime are rewritten on every start.

For a local build of the workbench, download the pinned, checksum-verified server with `scripts/download-kotlin-ls.sh` and let `theia download:plugins` install the pinned extension; the exact commands are in the [workbench README](https://github.com/projectcontinuum-org/continuum-workbench).
