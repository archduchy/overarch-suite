import { params } from '@nanostores/i18n'

/** Messages for a document's own styles: creating one from a picker, and the panel's list. */
export const stylePanelMessageDefaults = {
  localStyles: 'Styles',
  textStyles: 'Text styles',
  colorStyles: 'Color styles',
  effectStyles: 'Effect styles',
  gridStyles: 'Layout guide styles',
  noLocalStyles: 'No local styles',
  createStyle: 'Create style',
  createTextStyle: 'Create text style',
  createColorStyle: 'Create color style',
  createEffectStyle: 'Create effect style',
  createGridStyle: 'Create layout guide style',
  newStyleName: 'New style',
  styleName: 'Style name',
  styleFolderHint: 'Use / to put it in a folder, as in Brand/Primary.',
  editStyle: 'Edit style',
  detachStyle: 'Detach style',
  styleActions: params('{name} actions'),
  styleFolderName: 'Folder name',
  moveToFolder: 'Move to folder',
  noFolder: 'No folder',
  deleteFolder: 'Delete folder'
} as const
