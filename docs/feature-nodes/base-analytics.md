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

When you open the **Kotlin Script** node's dialog, the code editor gives you completion, hover information and error and warning markers from the Kotlin language server, so you see most mistakes before you run the workflow. Completion knows the names the node reports for its scripts. Today these are `row` (the current row) and `flow` (the flow variables, with `get`, `set` and `all`). A worker that does not report them yet gives you basic Kotlin and Java completion, hover and type errors (the Kotlin standard library and Java classes such as `java.util.ArrayList`), but no completion for `row` and `flow`; update the base feature to get the full editor. Node authors can report names for their own nodes, see [Design the settings dialog](../contributing/create-new-nodes/design-the-settings-dialog.md#giving-a-code-field-editor-intelligence-scriptcontext).

The editor is the workbench's own code editor working on a temporary file in the folder you have open, served by the same Kotlin extension (`fwcd.kotlin`) as your `.kt` files. While the dialog is open you will find the file under `.continuum-scripts` in your workspace; it is hidden from the Explorer and search and removed when you close the dialog. The folder carries its own `.gitignore`, so git ignores it.

The editor adds a hidden wrapper around your code so the server can analyse it. The wrapper is never shown and never stored: what you save is exactly what you typed.

When the editor cannot offer intelligence you get a plain code editor that still saves normally, with a note under it:

| Note | What to do |
|------|------------|
| Open a folder to enable code intelligence | Open a folder (**File → Open Folder**). The dialog needs a workspace to keep its temporary files in. |
| Trust this workspace to enable code intelligence | Approve workspace trust for the folder. The Kotlin extension does not run in an untrusted workspace. |
| Code intelligence is unavailable for this editor | The temporary files could not be written (for example the folder is read-only) or the editor could not start. You can still edit and save. |

The first time the dialog opens in a session the Kotlin server starts, so the first completions take a few seconds.

Other code fields in node dialogs are plain editors that honour the language and number of rows their node declares (for example FreeMarker for the Rest node's URL and payload, Markdown for the Claude system prompt, JSON for its output schema). Only the Kotlin Script field has code intelligence.

### Limits

- **No syntax-error markers.** The Kotlin language server in use (fwcd Kotlin language server 1.3.13) does not report syntax errors, so an unclosed bracket or parenthesis shows no marker. You only find out when the node runs the script. Type errors and unresolved names are marked.
- **Top-level declarations may be flagged.** Because your code sits inside a hidden function, a top-level `object`, `enum class`, `interface`, `typealias` or `const val` can be marked "cannot be local". Whether the node's script engine accepts such declarations has not been verified.
- **`.kts` files are only partly supported.** The extension reports a false error on the whole file. `.kt` files work.
- Completion items show no extra detail on selection (the server does not provide it), and the editor does not colour JSON.

For the memory this needs and how to size the workbench pod, see [Workbench pods and resources](../deployment/workbench-resources.md). For how it is built, see [Editor language intelligence](../architecture/language-intelligence.md).
