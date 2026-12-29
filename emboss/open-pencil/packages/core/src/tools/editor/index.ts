import { APP_TOOLS } from './app'
import { alignNodes, transformNodes } from './arrange'
import { deleteComment } from './comments'
import { editComponentProperty } from './component-properties'
import type { EditorToolDef, ListedTool } from './define'
import { setColorProfile, setThumbnail } from './document'
import { editGuides } from './guides'
import { editInstance } from './instances'
import { editMeasurement, updateAnnotation } from './notes'
import { editPage } from './pages'
import { adjustPath, placeTextOnPath } from './paths'
import { setProperties } from './properties'
import { editStatuses } from './statuses'
import { convertNodeType, wrapNodes } from './structure'
import { organizeStyles } from './styles'
import { findReplaceText } from './text'
import { editCollection, editMode, editVariable } from './variables'
import { editVariants } from './variants'

export { APP_TOOLS } from './app'
export type { EditorToolDef, EditorToolScope, ListedTool } from './define'

/**
 * What a person does in the editor that no tool of `ALL_TOOLS` does. They need an open editor,
 * so only the app's MCP server offers them.
 */
export const EDITOR_TOOLS: readonly EditorToolDef[] = [
  editPage,
  alignNodes,
  transformNodes,
  wrapNodes,
  convertNodeType,
  adjustPath,
  placeTextOnPath,
  setProperties,
  findReplaceText,
  editInstance,
  editComponentProperty,
  editVariants,
  editVariable,
  editCollection,
  editMode,
  organizeStyles,
  editGuides,
  updateAnnotation,
  editMeasurement,
  editStatuses,
  deleteComment,
  setThumbnail,
  setColorProfile
]

/** Every tool only a running app has, as the MCP server lists them. */
export const OPEN_EDITOR_TOOLS: readonly ListedTool[] = [...EDITOR_TOOLS, ...APP_TOOLS]
