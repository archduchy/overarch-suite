---
title: useSharedStyleBinding
description: Create, apply and detach local fill, stroke, text, effect, and grid styles.
---

# useSharedStyleBinding

`useSharedStyleBinding(kind)` exposes the selected nodes' shared-style reference, compatible local
style definitions, and undo-aware bind/detach actions.

```ts
import { useSharedStyleBinding } from '@open-pencil/vue/controls/shared-style'

const fillStyle = useSharedStyleBinding('fill')

fillStyle.bind('1:120')
fillStyle.unbind()
```

Supported kinds are `fill`, `stroke`, `text`, `effect`, and `grid`.

- `active` requires every selected node to support the requested style domain.
- `styleId` is the shared ID, `null`, or `MIXED`.
- `styles` lists compatible local definitions imported with the document.
- `bind(id)` applies supported style properties and the reference in one undo step.
- `canCreate` is whether the selection has one value a style can be made of.
- `create(name, description)` makes a style of that value and applies it to the selection in one undo
  step. It returns the new style's ID, or `null`. A `/` in the name puts the style in a folder.
- `unbind()` keeps the resolved properties and removes only the reference.
- Multi-selection changes are grouped into one undo entry.

Manual edits to fills, strokes, supported text properties, effects, or layout grids automatically
detach the matching style reference. Other style domains remain bound.

The editor renames, edits, duplicates, reorders, and deletes a document's own styles with
`renameStyle`, `updateStyle`, `duplicateStyle`, `moveStyle`, and `deleteStyles`. Styles from a library
are read-only there.

## Related APIs

- [useFillControls](./use-fill-controls)
- [useStrokeControls](./use-stroke-controls)
- [useTypography](./use-typography)
- [useEffectsControls](./use-effects-controls)
- [Property Panels guide](../../guides/property-panels)
