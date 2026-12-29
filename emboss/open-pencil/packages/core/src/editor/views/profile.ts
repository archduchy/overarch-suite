import { pickBy } from 'es-toolkit'

import type { DocumentKind } from '@open-pencil/scene-graph'

import { BOARD_GRID } from '#core/constants'
import {
  BOARD_TOOL_SHORTCUTS,
  BOARD_TOOLS,
  DECK_TOOL_SHORTCUTS,
  TOOL_SHORTCUTS,
  VECTOR_EDIT_TOOL_SHORTCUTS,
  VECTOR_EDIT_TOOLS
} from '#core/editor/tool-registry'
import type { Tool } from '#core/editor/types'
import type { PlayerScene } from '#core/present/player'
import type { PrototypeScene } from '#core/prototype/scene'

import {
  LAYER_EDIT_LEVELS,
  PATH_EDIT_LEVELS,
  type CanvasView,
  type EditorProfile,
  type EditorProfileInputs,
  type EditorRestrictions,
  type PreviewMotion
} from './types'

export const EDIT_VIEW: CanvasView = { id: 'edit' }
export const INSPECT_VIEW: CanvasView = { id: 'inspect' }

export function showView(state: { canvasView: CanvasView }, view: CanvasView): void {
  state.canvasView = view
}

/** A host that takes nothing away: the document's kind and the view decide everything. */
export const NO_HOST_RESTRICTIONS: EditorRestrictions = {
  readOnly: false,
  tools: null,
  pathEdits: 'all',
  layerEdits: 'all'
}

/**
 * The tools a read-only document keeps, as Figma's toolbar shows while a version is viewed, and
 * the zoom a held Z gives, which only moves the view.
 */
export const READ_ONLY_TOOLS: ReadonlySet<Tool> = new Set<Tool>(['SELECT', 'HAND', 'ZOOM'])

/** What inspecting takes away: every edit to layers, and the tools that make them. */
const INSPECT_RESTRICTIONS: EditorRestrictions = {
  readOnly: false,
  tools: new Set<Tool>(['SELECT', 'HAND', 'ZOOM', 'COMMENT', 'ANNOTATE', 'MEASURE']),
  pathEdits: 'handles',
  layerEdits: 'none'
}

/** What the document's kind decides: its tools and keys, its grids, and how deep a click goes. */
type DocumentBehaviour = Pick<
  EditorProfile,
  | 'edits'
  | 'tools'
  | 'pathEdits'
  | 'layerEdits'
  | 'toolKeys'
  | 'snapGrid'
  | 'dotGrid'
  | 'pixelGrid'
  | 'framesOpen'
  | 'sectionTitles'
  | 'lint'
  | 'rulers'
  | 'filmstrip'
  | 'minimap'
  | 'panelsOpen'
>

/** What the canvas's view decides: how the pointer, keys, chrome, and panels behave. */
type ViewBehaviour = Omit<EditorProfile, keyof DocumentBehaviour>

const DESIGN_BEHAVIOUR: DocumentBehaviour = {
  edits: true,
  tools: null,
  pathEdits: 'all',
  layerEdits: 'all',
  toolKeys: TOOL_SHORTCUTS,
  snapGrid: 1,
  dotGrid: null,
  pixelGrid: true,
  framesOpen: true,
  sectionTitles: 'fill',
  lint: true,
  rulers: true,
  filmstrip: false,
  minimap: true,
  panelsOpen: true
}

const DOCUMENT_BEHAVIOURS: Readonly<Record<DocumentKind, DocumentBehaviour>> = {
  design: DESIGN_BEHAVIOUR,
  // A slide is drawn with everything a design is.
  slides: { ...DESIGN_BEHAVIOUR, toolKeys: DECK_TOOL_SHORTCUTS, filmstrip: true, minimap: false },
  board: {
    edits: true,
    tools: BOARD_TOOLS,
    pathEdits: 'all',
    layerEdits: 'all',
    toolKeys: BOARD_TOOL_SHORTCUTS,
    snapGrid: BOARD_GRID,
    dotGrid: BOARD_GRID,
    pixelGrid: false,
    framesOpen: false,
    sectionTitles: 'outline',
    lint: false,
    rulers: false,
    filmstrip: false,
    minimap: true,
    panelsOpen: false
  }
}

const EDIT_BEHAVIOUR: ViewBehaviour = {
  pointer: 'tools',
  shortcuts: 'all',
  editChrome: true,
  live: null,
  inspecting: false,
  panels: true,
  leaveTo: null,
  presentation: null
}

/** A preview runs the design: the canvas only pans, and its controls take the pointer. */
function playBehaviour(revision: number, motion: PreviewMotion): ViewBehaviour {
  return {
    pointer: 'pan',
    shortcuts: 'view',
    editChrome: false,
    live: { revision, motion },
    inspecting: false,
    panels: false,
    leaveTo: EDIT_VIEW,
    presentation: null
  }
}

/** A presentation shows the deck alone, as `scene` gives it: no tools, no chrome, no edits. */
function presentBehaviour(scene: () => PlayerScene | PrototypeScene): ViewBehaviour {
  return {
    pointer: 'pan',
    shortcuts: 'view',
    editChrome: false,
    live: null,
    inspecting: false,
    panels: false,
    leaveTo: EDIT_VIEW,
    presentation: scene
  }
}

function viewBehaviour(view: CanvasView): ViewBehaviour {
  if (view.id === 'play') return playBehaviour(view.revision, view.motion)
  if (view.id === 'inspect') return { ...EDIT_BEHAVIOUR, inspecting: true }
  return view.id === 'present' ? presentBehaviour(view.scene) : EDIT_BEHAVIOUR
}

/** The tools both offer; null offers every tool. */
function commonTools(
  a: ReadonlySet<Tool> | null,
  b: ReadonlySet<Tool> | null
): ReadonlySet<Tool> | null {
  if (!a) return b
  if (!b) return a
  return new Set([...a].filter((tool) => b.has(tool)))
}

/** Narrows a profile by the host's restrictions; a restriction only ever takes away. */
function restrict(profile: EditorProfile, restrictions: EditorRestrictions): EditorProfile {
  let tools = commonTools(profile.tools, restrictions.tools)
  if (restrictions.readOnly) tools = commonTools(tools, READ_ONLY_TOOLS)
  return {
    ...profile,
    edits: profile.edits && !restrictions.readOnly,
    tools,
    // A key whose tool is taken away picks nothing.
    toolKeys: tools
      ? pickBy(profile.toolKeys, (tool) => !!tool && tools.has(tool))
      : profile.toolKeys,
    pathEdits: narrower(PATH_EDIT_LEVELS, profile.pathEdits, restrictions.pathEdits),
    layerEdits: restrictions.readOnly
      ? 'none'
      : narrower(LAYER_EDIT_LEVELS, profile.layerEdits, restrictions.layerEdits)
  }
}

/** The narrower of two levels of a restriction, whose levels are listed widest first. */
function narrower<L extends string>(levels: readonly L[], a: L, b: L): L {
  return levels.indexOf(a) > levels.indexOf(b) ? a : b
}

/**
 * The profile a canvas behaves by: what its document is for, then the view it shows, narrowed by
 * the host's restrictions. Pass the pane's own state, since each pane shows its own view.
 */
export function resolveEditorProfile(state: EditorProfileInputs): EditorProfile {
  const behaviour = DOCUMENT_BEHAVIOURS[state.documentKind]
  const toolKeys = offersVectorTools(state)
    ? { ...behaviour.toolKeys, ...VECTOR_EDIT_TOOL_SHORTCUTS }
    : behaviour.toolKeys
  const profile = { ...behaviour, toolKeys, ...viewBehaviour(state.canvasView) }
  return restrict(
    profile.inspecting ? restrict(profile, INSPECT_RESTRICTIONS) : profile,
    state.hostRestrictions
  )
}

/** Whether a path is open whose points may change, which the vector edit tools work on. */
export function offersVectorTools(state: EditorProfileInputs): boolean {
  return !!state.nodeEditState && state.hostRestrictions.pathEdits === 'all'
}

/**
 * The tool, if the profile offers it, or Move: a tool the profile stops offering, as when a
 * document opens as a board, turns into one, or goes read-only, gives way to Move.
 */
export function offeredTool(state: EditorProfileInputs, tool: Tool): Tool {
  const { tools } = resolveEditorProfile(state)
  if (VECTOR_EDIT_TOOLS.has(tool) && !offersVectorTools(state)) return 'SELECT'
  return !tools || tools.has(tool) ? tool : 'SELECT'
}
