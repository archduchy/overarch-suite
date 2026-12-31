import { computed } from 'vue'

import { readIcon } from '@open-pencil/scene-graph/icons'

import { clipChange, toggleClip } from './clip'
import type { EditorCommandMapOptions } from './context'
import { canSwapPaint, swapFillAndStroke, unhideAllLayers, unlockAllLayers } from './layer-batch'
import { openPathAdjustment } from './path-adjustment'
import { createSelectSameCommands } from './select-same'
import { addAutoLayoutToSelection, selectedMaskTarget } from './selected'
import type { EditorCommand, EditorCommandId } from './types'

type SelectionCommandId = Extract<EditorCommandId, `selection.${string}`>

export function createSelectionCommands(
  options: EditorCommandMapOptions
): Record<SelectionCommandId, EditorCommand> {
  const { editor, selection, capabilities, messages: t, otherPages, moveSelectionToPage } = options

  function arrangeSelection(arrangement: Parameters<typeof editor.arrangeNodes>[1]) {
    void editor
      .arrangeNodes([...selection.selectedIds.value], arrangement)
      .catch((error: unknown) => {
        console.error('[Vue] Arrange failed:', error)
      })
  }

  return {
    'selection.selectAll': {
      id: 'selection.selectAll',
      get label() {
        return t.value.selectAll
      },
      enabled: capabilities.canSelectAll,
      run: () => editor.selectAll()
    },
    'selection.selectInverse': {
      id: 'selection.selectInverse',
      get label() {
        return t.value.selectInverse
      },
      enabled: capabilities.canSelectAll,
      run: () => editor.selectInverse()
    },
    ...createSelectSameCommands(options),
    'selection.selectMatchingLayers': {
      id: 'selection.selectMatchingLayers',
      get label() {
        return t.value.selectMatchingLayers
      },
      enabled: capabilities.canSelectMatchingLayers,
      run: () => editor.selectMatchingLayers()
    },
    'selection.resetInstanceChanges': {
      id: 'selection.resetInstanceChanges',
      get label() {
        return t.value.resetInstanceChanges
      },
      enabled: selection.canResetInstanceChanges,
      run: () => editor.resetInstanceChanges()
    },
    'selection.pushInstanceChanges': {
      id: 'selection.pushInstanceChanges',
      get label() {
        return t.value.pushInstanceChanges
      },
      enabled: selection.canPushInstanceChanges,
      run: () => editor.pushInstanceChanges()
    },
    'selection.selectChildren': {
      id: 'selection.selectChildren',
      get label() {
        return t.value.selectChildren
      },
      enabled: selection.hasSelection,
      run: () => editor.selectChildren()
    },
    'selection.selectParent': {
      id: 'selection.selectParent',
      get label() {
        return t.value.selectParent
      },
      enabled: selection.hasSelection,
      run: () => editor.selectParent()
    },
    'selection.selectNextSibling': {
      id: 'selection.selectNextSibling',
      get label() {
        return t.value.selectNextSibling
      },
      enabled: selection.hasSelection,
      run: () => editor.selectNextSibling()
    },
    'selection.selectPreviousSibling': {
      id: 'selection.selectPreviousSibling',
      get label() {
        return t.value.selectPreviousSibling
      },
      enabled: selection.hasSelection,
      run: () => editor.selectPreviousSibling()
    },
    'selection.duplicate': {
      id: 'selection.duplicate',
      get label() {
        return t.value.duplicate
      },
      enabled: capabilities.canDuplicate,
      run: () => editor.duplicateSelected()
    },
    'selection.delete': {
      id: 'selection.delete',
      get label() {
        return t.value.delete
      },
      enabled: capabilities.canDelete,
      run: () => editor.deleteSelected()
    },
    'selection.group': {
      id: 'selection.group',
      get label() {
        return t.value.groupSelection
      },
      enabled: capabilities.canGroup,
      run: () => editor.groupSelected()
    },
    'selection.frameSelection': {
      id: 'selection.frameSelection',
      get label() {
        return t.value.frameSelection
      },
      enabled: capabilities.canFrameSelection,
      run: () => editor.frameSelection()
    },
    'selection.wrapInSection': {
      id: 'selection.wrapInSection',
      get label() {
        return t.value.wrapInSection
      },
      enabled: capabilities.canWrapInSection,
      run: () => editor.wrapSelectionInSection()
    },
    'selection.ungroup': {
      id: 'selection.ungroup',
      get label() {
        return t.value.ungroup
      },
      enabled: capabilities.canUngroup,
      run: () => editor.ungroupSelected()
    },
    'selection.createComponent': {
      id: 'selection.createComponent',
      get label() {
        return t.value.createComponent
      },
      enabled: capabilities.canCreateComponent,
      run: () => editor.createComponentFromSelection()
    },
    'selection.createComponentSet': {
      id: 'selection.createComponentSet',
      get label() {
        return t.value.createComponentSet
      },
      enabled: capabilities.canCreateComponentSet,
      run: () => editor.createComponentSetFromComponents()
    },
    'selection.createInstance': {
      id: 'selection.createInstance',
      get label() {
        return t.value.createInstance
      },
      enabled: capabilities.canCreateInstance,
      run: () => {
        const node = selection.selectedNode.value
        if (node?.type === 'COMPONENT') editor.createInstanceFromComponent(node.id)
      }
    },
    'selection.detachInstance': {
      id: 'selection.detachInstance',
      get label() {
        return t.value.detachInstance
      },
      enabled: capabilities.canDetachInstance,
      run: () => editor.detachInstance()
    },
    'selection.detachIcon': {
      id: 'selection.detachIcon',
      get label() {
        return t.value.detachIcon
      },
      enabled: capabilities.canDetachIcon,
      run: () => {
        const icons = editor.getSelectedNodes().filter((node) => readIcon(node))
        editor.undo.runBatch('Detach icon', () => {
          for (const icon of icons) editor.detachIcon(icon.id)
        })
      }
    },
    'selection.setAsThumbnail': {
      id: 'selection.setAsThumbnail',
      get label() {
        return t.value.setAsThumbnail
      },
      enabled: capabilities.canSetAsThumbnail,
      run: () => {
        const node = editor.getSelectedNode()
        if (node) editor.setDocumentThumbnailNode(node.id)
      }
    },
    'selection.restoreDefaultThumbnail': {
      id: 'selection.restoreDefaultThumbnail',
      get label() {
        return t.value.restoreDefaultThumbnail
      },
      enabled: capabilities.canRestoreDefaultThumbnail,
      run: () => editor.setDocumentThumbnailNode(null)
    },
    'selection.goToMainComponent': {
      id: 'selection.goToMainComponent',
      get label() {
        return t.value.goToMainComponent
      },
      enabled: capabilities.canGoToMainComponent,
      run: () => void editor.goToMainComponent()
    },
    'selection.createSlot': {
      id: 'selection.createSlot',
      get label() {
        return t.value.createSlot
      },
      enabled: capabilities.canCreateSlot,
      run: () => void editor.createSlot()
    },
    'selection.wrapInAutoLayout': {
      id: 'selection.wrapInAutoLayout',
      get label() {
        return t.value.addAutoLayout
      },
      enabled: capabilities.canWrapInAutoLayout,
      run: () => addAutoLayoutToSelection(editor)
    },
    'selection.toggleMask': {
      id: 'selection.toggleMask',
      get label() {
        const target = selectedMaskTarget(editor.getSelectedNodes(), editor)
        return target?.isMask ? t.value.removeMask : t.value.useAsMask
      },
      enabled: capabilities.canToggleMask,
      run: () => {
        const nodes = editor.getSelectedNodes()
        const target = selectedMaskTarget(nodes, editor)
        if (!target) return
        // Several layers go in a mask group, so only they are clipped, as in Figma.
        if (nodes.length > 1 && !target.isMask) {
          editor.useSelectionAsMask()
          return
        }
        editor.updateNodeWithUndo(
          target.id,
          { isMask: !target.isMask },
          target.isMask ? 'Remove mask' : 'Use as mask'
        )
      }
    },
    'selection.toggleClip': {
      id: 'selection.toggleClip',
      get label() {
        const change = clipChange(editor.graph, editor.getSelectedNodes())
        return change?.isClipped === false ? t.value.stopClipping : t.value.clipToBelow
      },
      enabled: capabilities.canToggleClip,
      run: () => toggleClip(editor, editor.getSelectedNodes())
    },
    'selection.bringForward': {
      id: 'selection.bringForward',
      get label() {
        return t.value.bringForward
      },
      enabled: capabilities.canBringToFront,
      run: () => editor.bringForward()
    },
    'selection.bringToFront': {
      id: 'selection.bringToFront',
      get label() {
        return t.value.bringToFront
      },
      enabled: capabilities.canBringToFront,
      run: () => editor.bringToFront()
    },
    'selection.sendBackward': {
      id: 'selection.sendBackward',
      get label() {
        return t.value.sendBackward
      },
      enabled: capabilities.canSendToBack,
      run: () => editor.sendBackward()
    },
    'selection.sendToBack': {
      id: 'selection.sendToBack',
      get label() {
        return t.value.sendToBack
      },
      enabled: capabilities.canSendToBack,
      run: () => editor.sendToBack()
    },
    'selection.toggleVisibility': {
      id: 'selection.toggleVisibility',
      get label() {
        return t.value.showHide
      },
      enabled: capabilities.canToggleVisibility,
      run: () => editor.toggleVisibility()
    },
    'selection.toggleLock': {
      id: 'selection.toggleLock',
      get label() {
        return t.value.lockUnlock
      },
      enabled: capabilities.canToggleLock,
      run: () => editor.toggleLock()
    },
    'selection.unlockAll': {
      id: 'selection.unlockAll',
      get label() {
        return t.value.unlockAll
      },
      enabled: computed(() => true),
      run: () => unlockAllLayers(editor)
    },
    'selection.unhideAll': {
      id: 'selection.unhideAll',
      get label() {
        return t.value.unhideAll
      },
      enabled: computed(() => true),
      run: () => unhideAllLayers(editor)
    },
    'selection.swapPaint': {
      id: 'selection.swapPaint',
      get label() {
        return t.value.swapPaint
      },
      enabled: computed(() => canSwapPaint(editor)),
      run: () => swapFillAndStroke(editor)
    },
    'selection.flipHorizontal': {
      id: 'selection.flipHorizontal',
      get label() {
        return t.value.flipHorizontal
      },
      enabled: capabilities.canFlip,
      run: () => editor.flipNodes([...selection.selectedIds.value], 'horizontal')
    },
    'selection.flipVertical': {
      id: 'selection.flipVertical',
      get label() {
        return t.value.flipVertical
      },
      enabled: capabilities.canFlip,
      run: () => editor.flipNodes([...selection.selectedIds.value], 'vertical')
    },
    'selection.isometricTop': {
      id: 'selection.isometricTop',
      get label() {
        return t.value.isometricTop
      },
      enabled: capabilities.canLayIsometric,
      run: () => editor.setIsometricFace([...selection.selectedIds.value], 'top')
    },
    'selection.isometricLeft': {
      id: 'selection.isometricLeft',
      get label() {
        return t.value.isometricLeft
      },
      enabled: capabilities.canLayIsometric,
      run: () => editor.setIsometricFace([...selection.selectedIds.value], 'left')
    },
    'selection.isometricRight': {
      id: 'selection.isometricRight',
      get label() {
        return t.value.isometricRight
      },
      enabled: capabilities.canLayIsometric,
      run: () => editor.setIsometricFace([...selection.selectedIds.value], 'right')
    },
    'selection.isometricFlat': {
      id: 'selection.isometricFlat',
      get label() {
        return t.value.isometricFlat
      },
      enabled: capabilities.canLayFlat,
      run: () => editor.setIsometricFace([...selection.selectedIds.value], null)
    },
    'selection.distributeHorizontal': {
      id: 'selection.distributeHorizontal',
      get label() {
        return t.value.distributeHorizontal
      },
      enabled: capabilities.canDistribute,
      run: () => editor.distributeNodes([...selection.selectedIds.value], 'horizontal')
    },
    'selection.distributeVertical': {
      id: 'selection.distributeVertical',
      get label() {
        return t.value.distributeVertical
      },
      enabled: capabilities.canDistribute,
      run: () => editor.distributeNodes([...selection.selectedIds.value], 'vertical')
    },
    'selection.tidyUp': {
      id: 'selection.tidyUp',
      get label() {
        return t.value.tidyUp
      },
      enabled: capabilities.canArrange,
      run: () => editor.tidyNodes([...selection.selectedIds.value])
    },
    'selection.packHorizontal': {
      id: 'selection.packHorizontal',
      get label() {
        return t.value.packHorizontal
      },
      enabled: capabilities.canArrange,
      run: () => editor.packNodes([...selection.selectedIds.value], 'horizontal')
    },
    'selection.packVertical': {
      id: 'selection.packVertical',
      get label() {
        return t.value.packVertical
      },
      enabled: capabilities.canArrange,
      run: () => editor.packNodes([...selection.selectedIds.value], 'vertical')
    },
    'selection.arrangeSpread': {
      id: 'selection.arrangeSpread',
      get label() {
        return t.value.arrangeSpread
      },
      enabled: capabilities.canAutoArrange,
      run: () => arrangeSelection({ layout: 'spread' })
    },
    'selection.arrangeCompact': {
      id: 'selection.arrangeCompact',
      get label() {
        return t.value.arrangeCompact
      },
      enabled: capabilities.canAutoArrange,
      run: () => arrangeSelection({ layout: 'compact' })
    },
    'selection.arrangePack': {
      id: 'selection.arrangePack',
      get label() {
        return t.value.arrangePack
      },
      enabled: capabilities.canAutoArrange,
      run: () => arrangeSelection({ layout: 'pack' })
    },
    'selection.arrangeFlowDown': {
      id: 'selection.arrangeFlowDown',
      get label() {
        return t.value.arrangeFlowDown
      },
      enabled: capabilities.canAutoArrange,
      run: () => arrangeSelection({ layout: 'flow', direction: 'TB' })
    },
    'selection.arrangeFlowRight': {
      id: 'selection.arrangeFlowRight',
      get label() {
        return t.value.arrangeFlowRight
      },
      enabled: capabilities.canAutoArrange,
      run: () => arrangeSelection({ layout: 'flow', direction: 'LR' })
    },
    'selection.arrangeTreeDown': {
      id: 'selection.arrangeTreeDown',
      get label() {
        return t.value.arrangeTreeDown
      },
      enabled: capabilities.canAutoArrange,
      run: () => arrangeSelection({ layout: 'tree', direction: 'TB' })
    },
    'selection.arrangeTreeRight': {
      id: 'selection.arrangeTreeRight',
      get label() {
        return t.value.arrangeTreeRight
      },
      enabled: capabilities.canAutoArrange,
      run: () => arrangeSelection({ layout: 'tree', direction: 'LR' })
    },
    'selection.arrangeRadial': {
      id: 'selection.arrangeRadial',
      get label() {
        return t.value.arrangeRadial
      },
      enabled: capabilities.canAutoArrange,
      run: () => arrangeSelection({ layout: 'radial' })
    },
    'selection.arrangeNetwork': {
      id: 'selection.arrangeNetwork',
      get label() {
        return t.value.arrangeNetwork
      },
      enabled: capabilities.canAutoArrange,
      run: () => arrangeSelection({ layout: 'network' })
    },
    'selection.booleanUnion': {
      id: 'selection.booleanUnion',
      get label() {
        return t.value.unionSelection
      },
      enabled: capabilities.canBooleanOperation,
      run: () => editor.booleanOperationSelected('UNION')
    },
    'selection.booleanSubtract': {
      id: 'selection.booleanSubtract',
      get label() {
        return t.value.subtractSelection
      },
      enabled: capabilities.canBooleanOperation,
      run: () => editor.booleanOperationSelected('SUBTRACT')
    },
    'selection.booleanIntersect': {
      id: 'selection.booleanIntersect',
      get label() {
        return t.value.intersectSelection
      },
      enabled: capabilities.canBooleanOperation,
      run: () => editor.booleanOperationSelected('INTERSECT')
    },
    'selection.booleanExclude': {
      id: 'selection.booleanExclude',
      get label() {
        return t.value.excludeSelection
      },
      enabled: capabilities.canBooleanOperation,
      run: () => editor.booleanOperationSelected('EXCLUDE')
    },
    'selection.flatten': {
      id: 'selection.flatten',
      get label() {
        return t.value.flattenSelection
      },
      enabled: capabilities.canFlatten,
      run: () => editor.flattenSelected()
    },
    'selection.outlineStroke': {
      id: 'selection.outlineStroke',
      get label() {
        return t.value.outlineStroke
      },
      enabled: capabilities.canOutlineStroke,
      run: () => editor.outlineStrokeSelected()
    },
    'selection.textOnPath': {
      id: 'selection.textOnPath',
      get label() {
        return t.value.textOnPath
      },
      enabled: capabilities.canPlaceTextOnPath,
      run: () => void editor.placeTextOnPath(editor.getSelectedNodes())
    },
    'selection.shapeBuilder': {
      id: 'selection.shapeBuilder',
      get label() {
        return t.value.shapeBuilder
      },
      enabled: capabilities.canBuildShapes,
      run: () => editor.setTool('SHAPE_BUILDER')
    },
    'selection.offsetPath': {
      id: 'selection.offsetPath',
      get label() {
        return t.value.offsetPath
      },
      enabled: capabilities.canOffsetPath,
      run: () => openPathAdjustment(editor, 'offset')
    },
    'selection.simplifyPath': {
      id: 'selection.simplifyPath',
      get label() {
        return t.value.simplifyPath
      },
      enabled: capabilities.canSimplifyPath,
      run: () => openPathAdjustment(editor, 'simplify')
    },
    'selection.moveToPage': {
      id: 'selection.moveToPage',
      get label() {
        return t.value.moveToPage
      },
      enabled: capabilities.canMoveToPage,
      run: () => {
        moveSelectionToPage(otherPages.value[0].id)
      }
    }
  }
}
