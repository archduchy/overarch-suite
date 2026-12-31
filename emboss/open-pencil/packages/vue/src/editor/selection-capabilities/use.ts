import { computed, shallowRef } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { canMakeBooleanSourceNode, layersToOutline } from '@open-pencil/core/canvas'
import { takesSkew } from '@open-pencil/core/geometry'
import { takesOwnPlacement } from '@open-pencil/scene-graph/slots'

import { clipChange } from '#vue/editor/commands/clip'
import { useEditorEvent } from '#vue/editor/events/use'
import { useSelectionState } from '#vue/editor/selection-state/use'
import { useSceneComputed } from '#vue/internal/scene-computed/use'

/**
 * Returns reactive booleans describing which selection-dependent actions are
 * currently available.
 *
 * This is useful for menus, toolbars, shortcuts, and action buttons that need
 * command-friendly capability checks.
 */
export function useSelectionCapabilities() {
  const selection = useSelectionState()
  const { editor, selectedIds, selectedNode, selectedCount, hasSelection } = selection
  // A change counter, not the undo manager itself: an editor that follows the active document
  // must answer for the document that is active now.
  const historyVersion = shallowRef(0)
  useEditorEvent('history:changed', () => {
    historyVersion.value++
  })

  const selectedNodesCanFlatten = useSceneComputed(() => {
    const nodes = editor.getSelectedNodes()
    return nodes.length > 0 && nodes.every((node) => canMakeBooleanSourceNode(node, editor.graph))
  })

  const canEditLayers = computed(() => resolveEditorProfile(editor.state).layerEdits === 'all')
  // A read-only document refuses undo and redo with every other edit.
  const canEdit = computed(() => resolveEditorProfile(editor.state).edits)

  return {
    /** Whether layers may change at all, which a version being viewed or an inspected design denies. */
    canEditLayers,
    selectedIds,
    selectedNode,
    canCopy: computed(() => hasSelection.value),
    canCut: computed(() => canEditLayers.value && hasSelection.value),
    canPaste: canEditLayers,
    canDelete: computed(() => hasSelection.value),
    canDuplicate: computed(() => hasSelection.value),
    canExportSelection: computed(() => hasSelection.value),
    canGroup: computed(() => hasSelection.value),
    canFrameSelection: computed(() => hasSelection.value),
    canWrapInSection: useSceneComputed(() => editor.canWrapSelectionInSection()),
    canUngroup: selection.canUngroup,
    canCreateComponent: computed(() => hasSelection.value),
    canCreateComponentSet: selection.canCreateComponentSet,
    canDetachInstance: computed(() => selection.isInstance.value),
    canDetachIcon: computed(() => selection.isIcon.value),
    canWrapInAutoLayout: computed(() => hasSelection.value),
    canToggleMask: computed(() => hasSelection.value),
    canToggleClip: useSceneComputed(
      () => clipChange(editor.graph, editor.getSelectedNodes()) !== null
    ),
    canBringToFront: computed(() => hasSelection.value),
    canSendToBack: computed(() => hasSelection.value),
    canToggleVisibility: computed(() => hasSelection.value),
    canToggleLock: computed(() => hasSelection.value),
    canFlip: useSceneComputed(() =>
      editor.getSelectedNodes().some((node) => takesOwnPlacement(editor.graph, node))
    ),
    canLayIsometric: selection.canLayIsometric,
    canLayFlat: useSceneComputed(() =>
      editor.getSelectedNodes().some((node) => node.skew !== 0 && takesSkew(editor.graph, node))
    ),
    canDistribute: useSceneComputed(() => editor.canDistributeNodes([...editor.state.selectedIds])),
    canArrange: useSceneComputed(() => editor.canArrangeNodes([...editor.state.selectedIds])),
    canAutoArrange: useSceneComputed(() =>
      editor.canAutoArrangeNodes([...editor.state.selectedIds])
    ),
    canBooleanOperation: computed(() => selectedCount.value >= 2 && selectedNodesCanFlatten.value),
    canFlatten: computed(() => selectedNodesCanFlatten.value),
    canOutlineStroke: useSceneComputed(
      () => layersToOutline(editor.getSelectedNodes(), editor.graph).length > 0
    ),
    canPlaceTextOnPath: useSceneComputed(() =>
      editor.canPlaceTextOnPath(editor.getSelectedNodes())
    ),
    canBuildShapes: useSceneComputed(() => editor.canBuildShapes(editor.getSelectedNodes())),
    canOffsetPath: useSceneComputed(() =>
      editor.canAdjustPaths(editor.getSelectedNodes(), 'offset')
    ),
    canSimplifyPath: useSceneComputed(() =>
      editor.canAdjustPaths(editor.getSelectedNodes(), 'simplify')
    ),
    canGoToMainComponent: computed(() => selection.isInstance.value),
    canCreateInstance: computed(() => selectedNode.value?.type === 'COMPONENT'),
    canCreateSlot: selection.canCreateSlot,
    canSetAsThumbnail: computed(() => selection.thumbnailAction.value === 'set'),
    canRestoreDefaultThumbnail: computed(() => selection.thumbnailAction.value === 'restore'),
    canMoveToPage: useSceneComputed(() => hasSelection.value && editor.graph.getPages().length > 1),
    canSelectAll: useSceneComputed(
      () => editor.graph.getChildren(editor.state.currentPageId).length > 0
    ),
    canSelectSame: {
      fill: useSceneComputed(() => editor.canSelectSame('fill')),
      stroke: useSceneComputed(() => editor.canSelectSame('stroke')),
      effect: useSceneComputed(() => editor.canSelectSame('effect')),
      textProperties: useSceneComputed(() => editor.canSelectSame('textProperties')),
      font: useSceneComputed(() => editor.canSelectSame('font')),
      instance: useSceneComputed(() => editor.canSelectSame('instance'))
    },
    canSelectMatchingLayers: useSceneComputed(() => editor.canSelectMatchingLayers()),
    // A pen point, a path change or typing not yet recorded becomes a step when undo runs, so undo
    // stays on while the pen draws, a path is open or text is edited.
    canUndo: useSceneComputed(
      () =>
        canEdit.value &&
        historyVersion.value >= 0 &&
        (editor.state.penState != null ||
          editor.state.nodeEditState != null ||
          editor.state.editingTextId != null ||
          editor.undo.canUndo)
    ),
    canRedo: useSceneComputed(
      () => canEdit.value && historyVersion.value >= 0 && editor.undo.canRedo
    ),
    canZoomToSelection: computed(() => hasSelection.value)
  }
}
