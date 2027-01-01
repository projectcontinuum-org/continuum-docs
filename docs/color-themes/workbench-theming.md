---
sidebar_label: "🎨 Workbench Theming"
sidebar_position: 3
---

# Workbench Theming

<Lead>

The workflow editor takes every colour from the active Theia theme. One pure function maps Theia colour tokens onto a Material UI (MUI) palette, one service feeds it on every theme change, and the CSS and components only ever read the palette.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="pink">continuum-workbench</Badge>
  <Badge color="amber">For contributors</Badge>
</Badges>

This page is for people changing the workbench (`workflow-editor-extension` in `continuum-workbench`). For what users see, read [Workbench Themes](./workbench-themes.md).

## How a theme change reaches the canvas

```mermaid
flowchart LR
  T["Theia theme<br/>changes"] --> S["ContinuumThemeService"]
  R["ColorRegistry<br/>changes"] --> S
  S -->|"token lookup + mode"| M["mapTheiaPalette<br/>(pure, src/common)"]
  M --> F["MuiThemeFactory"]
  F --> ST["MUIThemeStore<br/>(zustand)"]
  ST --> W["Widgets: ThemeProvider +<br/>CssVarsProvider"]
  W --> C["--mui-palette-* variables"]
  C --> CSS["Canvas, node and loop CSS"]
  ST --> MUI["MUI components"]
```

| Piece | Role |
|-------|------|
| `src/common/TheiaPaletteMapping.ts` | The single place that decides which Theia colour token feeds which palette role. Pure: it receives a lookup function (token id → colour) and the light/dark mode, and returns a plain palette object. It imports neither MUI nor Theia, so it runs under `node --test`. |
| `src/common/ThemeColor.ts` | Parses the colour formats Theia themes use and measures contrast ratios. |
| `src/common/ReadableAccent.ts`, `LoopStackSurfaces.ts`, `LoopTint.ts` | The contrast model for text and icons drawn in an accent colour (see below). |
| `src/browser/theme/ContinuumThemeService.ts` | Subscribes to the theme and colour-registry change events, builds the lookup from Theia's `ColorRegistry`, calls the mapping and writes one MUI theme into the store. |
| `src/browser/theme/MuiThemeFactory.ts`, `ContinuumComponentOverrides.ts` | Build the MUI theme from the palette and the shared component overrides. |
| `src/browser/theme/CssVarsThemeOptions.ts` | `toCssVarsThemeOptions(theme)`: makes the `--mui-palette-*` CSS variables follow the Theia theme. |

### Live switching

`ContinuumThemeService` rebuilds the theme on `ThemeService.onDidColorThemeChange` and on `ColorRegistry.onDidChange`. Theia fires the theme event before every listener has run, so the registry may still hold the previous theme's colours at that moment. The rebuild is therefore deferred to a microtask, and several triggers in one change coalesce into a single store write. Widgets subscribe to the store, so every open editor, viewer and side panel updates together.

Two rules keep this working:

- **Never assign to `theme.palette` at runtime.** The palette is computed once per theme change and replaced as a whole. (The editor used to copy the editor background into the theme once, on mount, which went stale after a switch.)
- **Publish CSS variables with `toCssVarsThemeOptions`.** Every widget that wraps its content in a CSS-variables provider (`experimental_extendTheme`) passes its theme through this helper. Without it, the dark colour scheme is rebuilt from MUI defaults and the variables would follow the operating system's colour preference instead of the Theia theme.

## The mapping

Each palette role has a **chain of Theia tokens**, most specific first. The first token that holds a usable colour wins. A colour is unusable when it is missing, empty, fully transparent, or not a parseable colour (for example a `var()` reference). If the whole chain is empty, the role takes a fallback from MUI's own defaults for the theme's mode. Light and high-contrast-light Theia themes map to MUI's light mode; dark and high-contrast to dark.

| Palette role | Theia tokens, in order |
|--------------|------------------------|
| `primary.main` (accent) | `focusBorder`, `button.background` |
| `secondary.main` (node border) | `contrastBorder`, `panel.border`, `editorWidget.border`, `button.secondaryBackground` |
| `error.main` | `editorError.foreground`, `errorForeground` |
| `warning.main` | `editorWarning.foreground` |
| `info.main` | `editorInfo.foreground` |
| `success.main` | `testing.iconPassed`, `charts.green`, `editorGutter.addedBackground` |
| `text.primary` | `foreground`, `editor.foreground` |
| `text.secondary` | `descriptionForeground` |
| `text.disabled` | `disabledForeground` |
| `divider` | `editorWidget.border`, `panel.border`, `contrastBorder` |
| `action.hover` | `list.hoverBackground` |
| `background.default` (canvas) | `editor.background`, `panel.background` |
| `background.paper` (panels, dialogs) | `panel.background`, `editorWidget.background` |

Some tokens a theme does not set still have a value from Theia's registry defaults, so the chain order matters: for the node border, a theme-specific `panel.border` is tried before the generic `editorWidget.border` default, which keeps Continuum Dark on its own purple.

Readability guards then run on the chosen colours:

| Guard | Rule |
|-------|------|
| Primary text | First chain colour with at least 4.5:1 contrast on the canvas, otherwise the mode's default text colour. |
| Secondary text | Shifted to a lighter or darker shade of itself until it reaches 4.5:1 on the canvas and on the panel surface. |
| Node border | Must reach 1.5:1 against the canvas in dark modes. The first chain colour that does wins, then the accent, then the mode's default. In light modes the bar is 3:1 and a failing colour is darkened (same hue) rather than replaced. |
| Status roles | Error, warning, success and info must not share a colour. The first keeps it; a later role with the same colour falls back to its own default. |

To add a palette role, extend `PALETTE_ROLES`, `ROLE_TOKEN_CHAINS` and `ROLE_FALLBACKS` and their spec in `src/common`, rather than adding a branch in the service or a component.

## Accent for borders, readable shade for text

The accent colour comes from the theme and is not guaranteed to be readable as text. The palette therefore has two values per accent:

- `primary.main` / `secondary.main`: the theme's colour, used for **borders and fills** only.
- `primary.readable` / `secondary.readable`: a lighter or darker shade of the same hue (or the theme's text colour as a last resort) that reaches 4.5:1 on every surface it can appear on. Use it for **text and icons**.

In CSS the shade is `--mui-palette-primary-readable` and `--mui-palette-secondary-readable`. `ContinuumComponentOverrides.ts` applies it centrally to MUI text and outlined buttons, icon buttons, the selected tab, checked checkboxes and radios, progress spinners, links and focused form labels, so a component rarely needs to pick it by hand. A new place that draws an accent as text or an icon should use the variable or an override there, never raw `main`.

`ReadableAccent.ts` picks the shade against a list of surfaces: the canvas, the dialog surface, and 20 % washes of the accent colours over each.

### Node and loop contrast model

Loop boxes are translucent (`LOOP_FILL_ALPHA`, 16 %) and nest, so the tints add up and the surface behind a loop caption gets lighter or darker with depth. `LoopStackSurfaces.ts` composites the loop box of each nesting level over the level before it, up to the deepest level the canvas distinguishes (`MAX_LOOP_NESTING_LEVEL`, level 3, which is four nested loops). It also models the member badge fill over the member node's tint. `secondary.readable` is chosen to reach 4.5:1 on all of those surfaces; `primary.readable` is not, because the primary accent is not used for loop captions.

The level-to-accent order (`loopTintCandidates`) is defined once in `LoopStackSurfaces.ts` and used by both the loop component (through the `useLoopTint` hook) and the contrast model, so what is drawn and what is measured cannot drift apart. `loopTintColor` skips an accent that repeats an earlier one, because a theme may give two accents the same colour (in Continuum Dark `primary` and `secondary` are both purple), so nesting levels 0, 1 and 2 stay distinct. Member nodes read their tint from the `--loop-member-tint` CSS variable.

Two limits to know about:

- Beyond nesting level 3 the tint repeats the level-3 look, so contrast is not bounded for deeper nesting.
- The member fill (10 %) and member badge (18 %) percentages in `LoopStackSurfaces.ts` mirror `BaseNode.css`. Nothing enforces that, so change both together.

## CSS rules

- Canvas, edge, node and loop CSS reads `--mui-palette-*` only. Do not use `--theia-*` colour variables or hard-coded colours or hex fallbacks there, or part of the canvas will stop following the theme. (`--theia-*` font variables are fine.)
- Status colours come from the shared status table (`ExecutionStatusPresentation.ts`) as palette tokens such as `info.main` and `error.main`. Colour any new state through that table.
- In React code, use palette tokens (`borderColor: 'error.main'`) instead of literal colours.

## Testing

The mapping, the colour maths and the contrast model are pure and have `node:test` specs next to them in `src/common`. They cover each role's chain and fallbacks, the guards, the immutability of inputs, and, for six theme token sets (Continuum Dark and Light, the built-in light and dark themes, and both high-contrast themes), that every readable shade reaches 4.5:1 on its surfaces and the light-mode border reaches 3:1.

```bash
yarn workspace @continuum/workflow-editor-extension test
```

To see a change on a real canvas, open a workflow with nested loops and a member node, then switch themes with **Preferences: Color Theme**.
