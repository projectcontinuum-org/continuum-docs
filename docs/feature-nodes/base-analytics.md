---
sidebar_label: "📊 Base Analytics"
sidebar_position: 1
---

# Base Analytics Nodes

[`continuum-feature-base`](https://github.com/projectcontinuum-org/continuum-feature-base) ships 16 production-ready nodes for data transformation, filtering, aggregation, REST integration, scripting, and anomaly detection.

<Badges>
  <Badge color="purple">16 nodes</Badge>
  <Badge color="cyan">Kotlin / Spring Boot</Badge>
  <Badge color="green">Data · Transform · Filter · REST · Scripting</Badge>
</Badges>

| Category | Node | Description |
|----------|------|-------------|
| Data | Create Table | Creates a structured table from FreeMarker template configuration |
| Data | Column Join | Joins two columns from left and right tables into one output column |
| Data | Joint Node | Joins input strings into one |
| Data | Join on Multiple Keys | Performs inner join on two tables using two key columns from each table |
| Transform | Pivot Columns | Pivots table so pivot column values become new columns with value column as cell values |
| Transform | JSON Exploder | Parses JSON strings and flattens keys into new columns |
| Transform | Column Splitter | Splits a column into two parts |
| Transform | Kotlin Script | Runs a Kotlin script for each row, adding a `script_result` column |
| Filter | Dynamic Row Filter | Filters rows where the specified column value is greater than the threshold |
| Filter | Conditional Splitter | Splits rows into two outputs based on threshold comparison |
| Aggregation | Time Window Aggregator | Aggregates values into time windows, summing by window buckets |
| Aggregation | Batch Accumulator | Groups rows into batches and adds `batch_id` and `row_count` columns |
| Text | Text Normalizer | Normalizes text by trimming, lowercasing, and removing non-alphanumeric characters |
| Security | Crypto Hasher | Generates SHA-256 hash of column values |
| Analytics | Anomaly Detector (Z-Score) | Detects outliers using Z-score method (flags values with \|Z\| > 2) |
| Integration | REST Client | Makes HTTP requests for each row using FreeMarker templated URLs and payloads |

See the [`continuum-feature-base` README](https://github.com/projectcontinuum-org/continuum-feature-base) for build instructions and dependencies.

## Editing a Kotlin script in the workbench

When you open the **Kotlin Script** node's dialog, the code editor gives you completion, hover information and error and warning markers from a Kotlin language server, so you see most mistakes before you run the workflow. Completion knows the names the node reports for its scripts. Today these are `row` (the current row) and `flow` (the flow variables, with `get`, `set` and `all`). A worker that does not report them yet gives you a plain code editor; update the base feature to get the full editor. Node authors can report names for their own nodes, see [Design the settings dialog](../contributing/create-new-nodes/design-the-settings-dialog.md#giving-a-code-field-editor-intelligence-scriptcontext).

A small status chip under the editor shows what the language server is doing:

| Chip text | Meaning |
|-----------|---------|
| Kotlin language server starting… | The server is starting. The first completions appear after a few seconds; the very first start on a fresh workbench is slower. |
| Kotlin language server ready | Completion, hover and markers are live. |
| Kotlin language server unavailable | The server is not running (for example it was restarted and did not recover). The editor keeps working like a plain text box and you can still save. |

The editor adds a hidden wrapper around your code so the server can analyse it. The wrapper is never shown and never stored: what you save is exactly what you typed.

Real `.kt` files you open from the workspace use a different tool, the `fwcd.kotlin` extension, which runs its own language server. Only the Script node dialog uses the editor described here.

### Limits

- **No syntax-error markers.** The Kotlin language server in use (fwcd Kotlin language server 1.3.13) does not report syntax errors, so an unclosed bracket or parenthesis shows no marker. You only find out when the node runs the script. Type errors and unresolved names are marked.
- **Top-level declarations may be flagged.** Because your code sits inside a hidden function, a top-level `object`, `enum class`, `interface`, `typealias` or `const val` can be marked "cannot be local". Whether the node's script engine accepts such declarations has not been verified.
- **`.kts` files are only partly supported.** The extension reports a false error on the whole file. `.kt` files work.
- Completion items show no extra detail on selection (the server does not provide it), and the editor does not colour JSON.

For the memory this needs and how to size the workbench pod, see [Workbench pods and resources](../deployment/workbench-resources.md). For how it is built, see [Editor language intelligence](../architecture/language-intelligence.md).
