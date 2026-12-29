import type { SceneNode } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { createSelectionActions } from '#core/editor/selection'
import type { createStructureActions } from '#core/editor/structure'
import type { LayerType } from '#core/editor/structure/layer-type'
import type { createTextActions } from '#core/editor/text'

type SelectionActions = ReturnType<typeof createSelectionActions>
type StructureActions = ReturnType<typeof createStructureActions>

type TextActions = Pick<ReturnType<typeof createTextActions>, 'runTextEditStep'>

export function createStructureBridge(
  structure: StructureActions,
  selection: SelectionActions,
  text: TextActions
) {
  return {
    // What was typed before a rename is its own step first, so undoing it takes its name back too.
    renameNode: (id: string, name: string) =>
      text.runTextEditStep(() => structure.renameNode(id, name)),
    wrapInAutoLayout: () => structure.wrapInAutoLayout(selection.getSelectedNodes()),
    groupSelected: () => structure.groupSelected(selection.getSelectedNodes()),
    useSelectionAsMask: () => structure.useAsMask(selection.getSelectedNodes()),
    frameSelection: () => structure.frameSelection(selection.getSelectedNodes()),
    /** Wraps the selection in a new section with room around it, as FigJam's toolbar does. */
    wrapSelectionInSection: () => structure.wrapInSection(selection.getSelectedNodes()),
    canWrapSelectionInSection: () => structure.canWrapInSection(selection.getSelectedNodes()),
    booleanOperationSelected: (operation: 'UNION' | 'SUBTRACT' | 'INTERSECT' | 'EXCLUDE') =>
      structure.booleanOperationSelected(selection.getSelectedNodes(), operation),
    flattenSelected: () => structure.flattenSelected(selection.getSelectedNodes()),
    outlineStrokeSelected: () => structure.outlineStrokeSelected(selection.getSelectedNodes()),
    /** Scales the selection evenly about a canvas point, as Figma's Scale tool does. */
    scaleSelected: (scale: number, anchor: Vector) =>
      structure.scaleLayers(selection.getSelectedNodes(), scale, anchor),
    ungroupSelected: () => structure.ungroupSelected(selection.getSelectedNodes()),
    canUngroupSelection: () => structure.canUngroup(selection.getSelectedNodes()),
    // The same for layers named by the caller, as an agent names them, whatever is selected.
    wrapLayersInAutoLayout: (nodes: SceneNode[]) => structure.wrapInAutoLayout(nodes),
    frameLayers: (nodes: SceneNode[]) => structure.frameSelection(nodes),
    maskLayers: (nodes: SceneNode[]) => structure.useAsMask(nodes),
    wrapLayersInSection: (nodes: SceneNode[]) => structure.wrapInSection(nodes),
    outlineLayerStrokes: (nodes: SceneNode[]) => structure.outlineStrokeSelected(nodes),
    /** Switches a layer to another type in place, as Figma's layer type menu does. */
    convertLayerType: (nodeId: string, type: LayerType) => structure.convertLayerType(nodeId, type)
  }
}
