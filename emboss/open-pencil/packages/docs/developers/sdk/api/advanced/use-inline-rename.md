---
title: useInlineRename
description: Inline rename state and focus-management helper.
---

# useInlineRename

`useInlineRename(onCommit)` manages editing state, focus, outside-click handling, and keyboard behavior for inline rename flows.

Use it in custom page lists, layer trees, or similar rename-in-place UIs.

Pass `{ enabled }` as the second argument to say when names can change. While it returns `false`, as in a read-only document, no rename starts, and one under way closes without its text.

Pass `{ onTab }` to go on to the next name with Tab, or to the one before with Shift+Tab. It runs once the current name is saved, with that name's id and whether Shift was held. Without it, Tab leaves the field as in any form.

## Related APIs

- [PageListRoot](../components/page-list-root)
- [LayerTreeItem](../components/layer-tree-item)
