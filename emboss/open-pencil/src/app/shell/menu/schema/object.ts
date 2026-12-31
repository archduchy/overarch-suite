import type { AppMenuGroupSchema } from './types'

/** The Object menu: grouping, masks, visibility, boolean operations, and components. */
export const OBJECT_MENU: AppMenuGroupSchema = {
  label: 'Object',
  feature: 'document',
  paletteIcon: 'layers',
  items: [
    {
      id: 'selection.group',
      label: 'Group Selection',
      command: 'selection.group'
    },
    {
      id: 'selection.frameSelection',
      label: 'Frame Selection',
      command: 'selection.frameSelection'
    },
    {
      id: 'selection.wrapInSection',
      label: 'Wrap in New Section',
      command: 'selection.wrapInSection'
    },
    {
      id: 'selection.ungroup',
      label: 'Ungroup Selection',
      command: 'selection.ungroup'
    },
    { type: 'separator' },
    {
      id: 'insert-icon',
      label: 'Insert Icon…',
      palette: { keywords: ['iconify', 'symbol', 'glyph', 'lucide'] }
    },
    { type: 'separator' },
    {
      id: 'picture.edit',
      label: 'Edit Picture',
      palette: { keywords: ['paint', 'brush', 'pixels', 'retouch'] }
    },
    {
      id: 'picture.new-empty',
      label: 'New Empty Picture…',
      palette: { keywords: ['paint', 'blank', 'pixels'] }
    },
    {
      id: 'picture.turn-into',
      label: 'Turn into a Picture',
      palette: { keywords: ['rasterize', 'pixels', 'merge', 'bitmap'] }
    },
    { type: 'separator' },
    {
      id: 'selection.toggleMask',
      label: 'Use as Mask',
      command: 'selection.toggleMask'
    },
    {
      id: 'selection.toggleClip',
      label: 'Clip to Layer Below',
      command: 'selection.toggleClip',
      palette: { keywords: ['clipping', 'inside', 'only on', 'release'] }
    },
    {
      id: 'selection.toggleVisibility',
      label: 'Show/Hide',
      command: 'selection.toggleVisibility'
    },
    {
      id: 'selection.toggleLock',
      label: 'Lock/Unlock',
      command: 'selection.toggleLock'
    },
    {
      id: 'selection.unhideAll',
      label: 'Unhide all on this page',
      command: 'selection.unhideAll'
    },
    {
      id: 'selection.unlockAll',
      label: 'Unlock all on this page',
      command: 'selection.unlockAll'
    },
    {
      id: 'selection.swapPaint',
      label: 'Swap fill and outline',
      command: 'selection.swapPaint'
    },
    { type: 'separator' },
    {
      id: 'selection.flipHorizontal',
      label: 'Flip Horizontal',
      command: 'selection.flipHorizontal'
    },
    {
      id: 'selection.flipVertical',
      label: 'Flip Vertical',
      command: 'selection.flipVertical'
    },
    {
      id: 'isometric',
      label: 'Isometric',
      sub: [
        { id: 'selection.isometricTop', label: 'Top Face', command: 'selection.isometricTop' },
        { id: 'selection.isometricLeft', label: 'Left Face', command: 'selection.isometricLeft' },
        {
          id: 'selection.isometricRight',
          label: 'Right Face',
          command: 'selection.isometricRight'
        },
        { type: 'separator' },
        { id: 'selection.isometricFlat', label: 'Lay Flat', command: 'selection.isometricFlat' }
      ]
    },
    { type: 'separator' },
    {
      id: 'selection.booleanUnion',
      label: 'Union selection',
      command: 'selection.booleanUnion'
    },
    {
      id: 'selection.booleanSubtract',
      label: 'Subtract selection',
      command: 'selection.booleanSubtract'
    },
    {
      id: 'selection.booleanIntersect',
      label: 'Intersect selection',
      command: 'selection.booleanIntersect'
    },
    {
      id: 'selection.booleanExclude',
      label: 'Exclude selection',
      command: 'selection.booleanExclude'
    },
    {
      id: 'selection.flatten',
      label: 'Flatten',
      command: 'selection.flatten'
    },
    {
      id: 'selection.outlineStroke',
      label: 'Outline stroke',
      command: 'selection.outlineStroke'
    },
    {
      id: 'selection.textOnPath',
      label: 'Text on path',
      command: 'selection.textOnPath'
    },
    {
      id: 'selection.shapeBuilder',
      label: 'Shape builder',
      command: 'selection.shapeBuilder'
    },
    {
      id: 'selection.offsetPath',
      label: 'Offset path',
      command: 'selection.offsetPath'
    },
    {
      id: 'selection.simplifyPath',
      label: 'Simplify path',
      command: 'selection.simplifyPath'
    },
    { type: 'separator' },
    {
      id: 'selection.createComponent',
      label: 'Create Component',
      command: 'selection.createComponent'
    },
    {
      id: 'selection.createComponentSet',
      label: 'Create Component Set',
      command: 'selection.createComponentSet'
    },
    {
      id: 'selection.createInstance',
      label: 'Create Instance',
      command: 'selection.createInstance'
    },
    {
      id: 'selection.createSlot',
      label: 'Create Slot',
      command: 'selection.createSlot'
    },
    {
      id: 'selection.goToMainComponent',
      label: 'Go to Main Component',
      command: 'selection.goToMainComponent'
    },
    {
      id: 'selection.detachInstance',
      label: 'Detach Instance',
      command: 'selection.detachInstance'
    },
    {
      id: 'selection.resetInstanceChanges',
      label: 'Reset All Changes',
      command: 'selection.resetInstanceChanges'
    },
    {
      id: 'selection.pushInstanceChanges',
      label: 'Push Changes to Main Component',
      command: 'selection.pushInstanceChanges'
    },
    {
      id: 'selection.detachIcon',
      label: 'Detach Icon',
      command: 'selection.detachIcon'
    },
    { type: 'separator' },
    {
      id: 'selection.moveToPage',
      label: 'Move to Page',
      command: 'selection.moveToPage',
      target: 'browser'
    },
    {
      id: 'selection.bringForward',
      label: 'Bring Forward',
      command: 'selection.bringForward'
    },
    {
      id: 'selection.bringToFront',
      label: 'Bring to Front',
      command: 'selection.bringToFront'
    },
    {
      id: 'selection.sendBackward',
      label: 'Send Backward',
      command: 'selection.sendBackward'
    },
    {
      id: 'selection.sendToBack',
      label: 'Send to Back',
      command: 'selection.sendToBack'
    }
  ]
}
