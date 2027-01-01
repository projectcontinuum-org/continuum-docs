---
sidebar_label: "🎨 Workbench Themes"
sidebar_position: 2
---

# Workbench Themes

<Lead>

The workflow canvas looks like part of the IDE around it. Nodes, edges, loops, panels and dialogs take their colours from the **active colour theme** of the workbench, and they change the moment you switch theme.

</Lead>

<Badges>
  <Badge color="cyan">Platform 0.0.23+</Badge>
  <Badge color="purple">Follows the IDE theme</Badge>
  <Badge color="green">No reload</Badge>
</Badges>

## Change the theme

<Steps>

1. Press <kbd>F1</kbd> (or open the Command Palette) and run **Preferences: Color Theme**.

2. Pick a theme from the list. Open workflow editors and run viewers recolour immediately; there is nothing to reload and nothing to save.

</Steps>

You can choose **Continuum Dark** and **Continuum Light** (the defaults), any of Theia's built-in light and dark themes, the **High Contrast** and **High Contrast Light** themes, and any theme you install. A theme you install works without any Continuum-specific setup.

## What follows the theme

| Where | What changes |
|-------|--------------|
| Workflow editor and run viewer | Canvas background, zoom controls, node cards, node borders, connection handles, edges, the selected-node highlight |
| Run state | Colours for scheduled, running, succeeded, failed, skipped and cancelled nodes, and for delivered edges |
| Loops | Loop box, header, caption, resize handles, and the tint of the member nodes inside a loop |
| Side panels | Node explorer and Workflow Runs |
| Dialogs | Node settings, schedule workflow, output viewers, and the loop condition editor (an invalid condition is outlined in the theme's error colour) |

The canvas background is the theme's **editor** background, so the canvas matches an open code editor next to it. Panels and dialogs use the theme's **panel** background.

Node shape and layout do not depend on the theme: corner radius, border width, the translucent card and its sizes stay the same in every theme.

## How the colours are chosen

- **Accent colours** (node border, selected node, handles, edges) come from the theme's own accent and border colours. In Continuum Dark that is the Continuum purple.
- **Status colours** come from the theme's error, warning, info and "passed" colours. Run states also carry a status label and icon, and scheduled, skipped and cancelled nodes use a dashed border (skipped and cancelled nodes are also dimmed), so states do not rely on colour alone. If a theme gives two status roles the same colour, the later one falls back to its standard colour so they stay apart.
- **Text and icons** are drawn in a lighter or darker shade of the accent, not the accent itself, so they stay readable on the canvas, in dialogs and on the tinted loop boxes. The pure accent is kept for borders and fills.
- **Missing colours.** If a theme does not define a colour the workbench needs, it falls back to the next-best colour of that theme and then to a standard light or dark default, so nothing ends up invisible.

:::note[A few things you may notice]

- In themes where the accent and the border colour are the same (Continuum Dark), a selected node is marked by a glow around its border rather than by a different border colour.
- Loop captions, icons and the `#id` chip on member nodes use a pale, low-saturation shade in dark themes and a dark grey in light themes. That is deliberate: loops can be nested, their tints stack, and the label has to stay readable at every depth the canvas draws (four levels).
- In light themes, a pale grey node border is darkened until it is clearly visible on the canvas.

:::

## Related

<CardGrid cols={2}>
  <Card icon="🏗️" title="How theming is built" color="pink" doc="color-themes/workbench-theming">
    How Theia colours are mapped onto the canvas, for contributors to the workbench.
  </Card>
  <Card icon="🔁" title="Loop" color="purple" doc="feature-nodes/loop">
    Build and run loops on the canvas.
  </Card>
</CardGrid>
