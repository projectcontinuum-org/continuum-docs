---
sidebar_label: "🖥️ Workbench Pods"
sidebar_position: 3
---

# Workbench pods and resources

<Lead>

How much memory a workbench pod gets by default, why the default went up, how to change the resources of a workbench that already exists, and what the Kotlin language support adds to the workbench image.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
</Badges>

## Default memory

A workbench created without a `resources` object (and the management UI's **Small** preset) now gets **memory request 2Gi and limit 4Gi**. It was 512Mi / 1Gi. The reason is the Kotlin language server behind the Kotlin Script node's editor: one server uses about 0.7 to 0.9 GB resident, and the rest of the pod (editor, terminals, other extensions) needs room beside it.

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
| Memory of one server | About 0.7 to 0.9 GB resident (measured). |
| Script dialog plus a `.kt` file open | Two servers, roughly 1.7 to 2 GB (an estimate, not measured). |
| How the Script dialog's server runs | One shared server for all Script dialogs of a workbench, started on first use. It stops after 10 minutes with no open script, runs with a 512 MB heap, and is restarted when it stops answering or its memory passes 1000 MB. |
| Many open scripts | With about 10 to 14 open scripts the 512 MB heap can fill; the server is then restarted and completions pause briefly. |
| Image | A Java 21 runtime (Temurin), the server and the pinned `fwcd.kotlin` extension are bundled. No network is needed at runtime. The image is about 0.4 GB larger than the previous release (415.8 MB measured). |

For a local build of the workbench, download the pinned, checksum-verified server with `scripts/download-kotlin-ls.sh` and let `theia download:plugins` install the pinned extension; the exact commands are in the [workbench README](https://github.com/projectcontinuum-org/continuum-workbench).
