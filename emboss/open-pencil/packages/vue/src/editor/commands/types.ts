import type { Component, ComputedRef } from 'vue'

export type EditorCommandId =
  | 'edit.undo'
  | 'edit.redo'
  | 'selection.selectAll'
  | 'selection.selectInverse'
  | 'selection.selectSameFill'
  | 'selection.selectSameStroke'
  | 'selection.selectSameEffect'
  | 'selection.selectSameTextProperties'
  | 'selection.selectSameFont'
  | 'selection.selectSameInstance'
  | 'selection.selectMatchingLayers'
  | 'selection.selectChildren'
  | 'selection.selectParent'
  | 'selection.selectNextSibling'
  | 'selection.selectPreviousSibling'
  | 'selection.duplicate'
  | 'selection.delete'
  | 'selection.group'
  | 'selection.frameSelection'
  | 'selection.wrapInSection'
  | 'selection.ungroup'
  | 'selection.createComponent'
  | 'selection.createComponentSet'
  | 'selection.createInstance'
  | 'selection.detachInstance'
  | 'selection.resetInstanceChanges'
  | 'selection.pushInstanceChanges'
  | 'selection.detachIcon'
  | 'selection.goToMainComponent'
  | 'selection.createSlot'
  | 'selection.setAsThumbnail'
  | 'selection.restoreDefaultThumbnail'
  | 'selection.wrapInAutoLayout'
  | 'selection.toggleMask'
  | 'selection.toggleClip'
  | 'selection.bringForward'
  | 'selection.bringToFront'
  | 'selection.sendBackward'
  | 'selection.sendToBack'
  | 'selection.toggleVisibility'
  | 'selection.toggleLock'
  | 'selection.unlockAll'
  | 'selection.unhideAll'
  | 'selection.swapPaint'
  | 'selection.flipHorizontal'
  | 'selection.flipVertical'
  | 'selection.isometricTop'
  | 'selection.isometricLeft'
  | 'selection.isometricRight'
  | 'selection.isometricFlat'
  | 'selection.distributeHorizontal'
  | 'selection.distributeVertical'
  | 'selection.tidyUp'
  | 'selection.packHorizontal'
  | 'selection.packVertical'
  | 'selection.arrangeSpread'
  | 'selection.arrangeCompact'
  | 'selection.arrangePack'
  | 'selection.arrangeFlowDown'
  | 'selection.arrangeFlowRight'
  | 'selection.arrangeTreeDown'
  | 'selection.arrangeTreeRight'
  | 'selection.arrangeRadial'
  | 'selection.arrangeNetwork'
  | 'selection.booleanUnion'
  | 'selection.booleanSubtract'
  | 'selection.booleanIntersect'
  | 'selection.booleanExclude'
  | 'selection.flatten'
  | 'selection.outlineStroke'
  | 'selection.textOnPath'
  | 'selection.shapeBuilder'
  | 'selection.offsetPath'
  | 'selection.simplifyPath'
  | 'selection.moveToPage'
  | 'view.toggleGuides'
  | 'view.toggleOutlines'
  | 'view.togglePixelPreview'
  | 'view.toggleAnnotations'
  | 'view.toggleInspect'
  | 'view.collapseLayers'
  | 'view.hideOthers'
  | 'view.zoom100'
  | 'view.zoomFit'
  | 'view.zoomSelection'
  | 'view.zoomNextFrame'
  | 'view.zoomPreviousFrame'
  | 'view.nextPage'
  | 'view.previousPage'

export interface EditorCommand {
  id: EditorCommandId
  label: string
  enabled: ComputedRef<boolean>
  run: () => void
}

export interface EditorCommandMenuItem {
  id?: EditorCommandId
  label: string
  shortcut?: string
  action?: () => void
  disabled?: boolean
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
  icon?: Component
}

export interface EditorCommandMenuSeparator {
  separator: true
}

export type EditorCommandMenuEntry = EditorCommandMenuItem | EditorCommandMenuSeparator
