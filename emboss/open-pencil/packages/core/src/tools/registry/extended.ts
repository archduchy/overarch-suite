import {
  analyzeClusters,
  analyzeColors,
  allowOverhang,
  analyzeOverlaps,
  analyzeSpacing,
  analyzeTypography,
  diffApply,
  diffShow,
  lint,
  lintFix
} from '#core/tools/analyze'
import { addAnnotation, listAnnotations, removeAnnotation } from '#core/tools/annotations'
import {
  designToComponentMap,
  designToTokens,
  exportCode,
  importDesignTokens
} from '#core/tools/codegen'
import { addComment, getComments, replyToComment, resolveComment } from '#core/tools/comments'
import {
  createInstance,
  createPage,
  createConnectorTool,
  createShape,
  createSlice,
  createVector,
  exposeInstanceSwap,
  fillTemplate,
  combineAsVariants,
  createSlot,
  fetchIconsTool,
  getBehaviour,
  importMermaid,
  importSVG,
  importWebPage,
  insertIcon,
  searchIconsTool,
  setBehaviour,
  setListingRole
} from '#core/tools/create'
import {
  drawInk,
  drawInside,
  mapColors,
  mirrorLayersTool,
  outlineGroup,
  patternFill,
  perspectiveBlocks,
  shadeShapeTool,
  tracePictureTool,
  warpLayers
} from '#core/tools/ink'
import {
  setBlend,
  setConstraints,
  setEffects,
  setFont,
  setFontRange,
  setImageFill,
  setMinMax
} from '#core/tools/modify'
import {
  editPicture,
  editPixels,
  layerMask,
  paint,
  readPixels,
  selectPixels
} from '#core/tools/pixels'
import { getPrototype, setInteractions, setPrototypeFrames } from '#core/tools/prototype'
import {
  diffJSX,
  getComponents,
  getCurrentPage,
  getDocumentInfo,
  getFontStatus,
  getPageTree,
  insertLibraryComponent,
  listAvailableFonts,
  listLibraries,
  listPages,
  getBounds,
  queryNodes,
  selectNodes,
  switchPage
} from '#core/tools/read'
import {
  exportRobloxChanges,
  exportRobloxScript,
  importRobloxScreen,
  previewRobloxScreen,
  setRobloxOptions
} from '#core/tools/roblox'
import type { ToolDef } from '#core/tools/schema'
import { createSlides, getDeck, moveSlides, setAnimations, setSlides } from '#core/tools/slides'
import { createSpec, editSpec, getSpec, setSpec } from '#core/tools/specs'
import { getStatuses, setStatus } from '#core/tools/statuses'
import {
  arrangeNodes,
  cloneNodes,
  flattenNodes,
  groupNodes,
  nodeAncestors,
  nodeBindings,
  nodeReplaceWith,
  nodeToComponent,
  ungroupNodes
} from '#core/tools/structure'
import { applyStyle, createStyle, deleteStyles, editStyle, listStyles } from '#core/tools/styles'
import {
  bindVariable,
  createCollection,
  createVariable,
  deleteCollection,
  deleteVariable,
  getCollection,
  getVariable,
  getVariableModes,
  listCollections,
  listVariables,
  setVariable,
  setVariableMode
} from '#core/tools/variables'
import {
  booleanOperation,
  exportImage,
  exportPDF,
  exportSVG,
  pathGet,
  pathSet,
  pathTransform,
  viewportGet,
  viewportSet
} from '#core/tools/vector'

/**
 * Extended tools not in CORE_TOOLS — variables, vector ops, analysis,
 * codegen, advanced structure, path manipulation, etc.
 */
export const EXTENDED_TOOLS: ToolDef[] = [
  // Read (advanced)
  getPageTree,
  getCurrentPage,
  listPages,
  selectNodes,
  queryNodes,
  getComponents,
  listLibraries,
  insertLibraryComponent,
  switchPage,
  getBounds,
  getComments,
  addComment,
  replyToComment,
  resolveComment,
  // Specs
  createSpec,
  getSpec,
  editSpec,
  setSpec,
  getStatuses,
  setStatus,
  listAnnotations,
  addAnnotation,
  removeAnnotation,
  // Styles
  listStyles,
  createStyle,
  editStyle,
  applyStyle,
  deleteStyles,
  // Prototype
  getPrototype,
  setInteractions,
  setPrototypeFrames,
  // Slides
  getDeck,
  createSlides,
  moveSlides,
  setSlides,
  setAnimations,
  getDocumentInfo,
  getFontStatus,
  listAvailableFonts,
  // Create (advanced)
  createShape,
  searchIconsTool,
  insertIcon,
  fetchIconsTool,
  combineAsVariants,
  createInstance,
  exposeInstanceSwap,
  fillTemplate,
  createSlot,
  getBehaviour,
  setBehaviour,
  setListingRole,
  createPage,
  createVector,
  createSlice,
  createConnectorTool,
  importSVG,
  importMermaid,
  importWebPage,
  // Modify (advanced)
  setEffects,
  setFont,
  setConstraints,
  setMinMax,
  setFontRange,
  setBlend,
  setImageFill,
  // Painting on pictures
  editPicture,
  paint,
  layerMask,
  selectPixels,
  editPixels,
  readPixels,
  // Structure (advanced)
  cloneNodes,
  groupNodes,
  ungroupNodes,
  flattenNodes,
  nodeToComponent,
  nodeAncestors,
  nodeBindings,
  nodeReplaceWith,
  arrangeNodes,
  // Variables
  listVariables,
  listCollections,
  getVariable,
  createVariable,
  setVariable,
  deleteVariable,
  bindVariable,
  setVariableMode,
  getVariableModes,
  getCollection,
  createCollection,
  deleteCollection,
  // Vector & export
  booleanOperation,
  pathGet,
  pathSet,
  pathTransform,
  viewportGet,
  viewportSet,
  exportSVG,
  exportPDF,
  exportImage,
  // Analyze & diff
  analyzeColors,
  analyzeTypography,
  lint,
  lintFix,
  analyzeSpacing,
  analyzeClusters,
  allowOverhang,
  analyzeOverlaps,
  diffShow,
  diffApply,
  diffJSX,
  // Roblox
  importRobloxScreen,
  exportRobloxChanges,
  setRobloxOptions,
  previewRobloxScreen,
  exportRobloxScript,
  // Drawing
  drawInk,
  drawInside,
  outlineGroup,
  mapColors,
  patternFill,
  mirrorLayersTool,
  perspectiveBlocks,
  shadeShapeTool,
  warpLayers,
  tracePictureTool,
  // Codegen
  designToTokens,
  importDesignTokens,
  designToComponentMap,
  exportCode
]
