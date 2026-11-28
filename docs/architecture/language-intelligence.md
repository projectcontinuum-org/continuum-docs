---
sidebar_label: "💡 Editor Language Intelligence"
sidebar_position: 7
---

# Editor language intelligence

<Lead>

How the workbench gives the Kotlin Script node's code editor completion, hover and diagnostics: the editor is a regular Theia Monaco editor on a temporary file, and the same `fwcd.kotlin` extension that edits `.kt` files serves it. User-facing behaviour is described with the [Kotlin Script node](../feature-nodes/base-analytics.md#editing-a-kotlin-script-in-the-workbench).

</Lead>

## Shape

There is no separate language-server process or protocol for the dialog. The workbench runs the VS Code extension `fwcd.kotlin` (pinned to one version and checksum) on Theia's plugin host, and the extension starts one Kotlin language server for the whole workbench. The dialog only has to give that server a real file to analyse:

1. When the dialog opens, the workbench writes a folder `<workspace>/.continuum-scripts/<id>/` containing two files: `ScriptFlowVariables.kt`, with the declarations the node reported in its `scriptContext`, and `Script.kt`, which wraps the user's text in a function whose parameters are the reported bindings. A node that reports nothing gets `Script.kt` only, wrapped in a function without parameters.
2. It creates a Monaco editor on `Script.kt` with Theia's own editor provider and shows it in the dialog. Theia sends every Monaco model to the extension host, so `fwcd.kotlin` attaches to it like to any open file and answers completion, hover and diagnostics. Nothing is bridged or proxied.
3. The wrapper lines (a package line, the function header and its closing brace) are hidden in the editor and the editor's value is only what the user typed, so what the dialog saves is exactly what was typed.
4. When the dialog closes the editor is disposed and the folder deleted.

The language server only analyses files under a workspace folder it was started with. That is why the files live in the opened workspace, and why a workbench with no folder open cannot offer intelligence.

## Which editor you get

The dialog's code editor decides in one place:

| Situation | Editor |
|---|---|
| A folder is open and trusted, and the node reported a valid `scriptContext` | The native editor with code intelligence, including the node's names |
| No folder is open | Plain editor, with the note "Open a folder to enable code intelligence" |
| The workspace is not trusted (the Kotlin extension does not run there) | Plain editor, with the note "Trust this workspace to enable code intelligence" |
| The files cannot be written or the editor cannot be created | Plain editor, with the note "Code intelligence is unavailable for this editor" |
| The node reported no `scriptContext`, or an invalid one | The native editor in basic mode: the wrapper function has no parameters and there is no `ScriptFlowVariables.kt`, so only the Kotlin standard library and Java are known. An invalid report is never used in the wrapper |

The plain editor uses its own language id (`continuum-kotlin-script`), so merely showing it does not start the Kotlin extension.

All other code fields (`format: "code"`) always use the plain editor and honour the `language` and `rows` of their UI schema options.

## Things to know before changing it

- **Positions are mapped.** The server sees the wrapped file; markers refer to the real file, so a position mapper converts between the user's text and the file, and markers inside the hidden lines are dropped.
- **Each script has its own package.** Scripts that share a package clash ("Conflicting overloads") when more than one is on the source path, so the generated package name carries a hash of the script's context.
- **Hidden lines are re-applied after programmatic replaces.** Setting a model's value resets Monaco's hidden areas, and hiding them uses an internal Monaco API. Re-test the editor after a Theia or Monaco upgrade.
- **Temporary files must not leak.** The folder `.continuum-scripts` is excluded from the Explorer and search through the seeded user settings (`files.exclude`, `search.exclude`). Folders left by a closed or crashed tab are swept when the workbench starts and when the workspace changes; a folder in use by another open tab is protected by a short lease that the tab keeps renewing. Symbolic-linked folders are never followed or deleted.
- **The extension's settings apply.** The `kotlin.languageServer.*` and `kotlin.java.*` settings of the workbench govern the dialog's server as well as `.kt` files.
- **Theia is pinned.** All `@theia/*` packages in the workbench are pinned to one exact version (1.74.1) and a spec checks they stay identical, because the native editor depends on Theia and Monaco internals.

## Run the specs

```bash
yarn workspace @continuum/workflow-editor-extension test
node --test scripts/*.spec.js
```

The [workbench README](https://github.com/projectcontinuum-org/continuum-workbench) lists the prerequisites (JDK 21 and the bundled server) and the scripts.
