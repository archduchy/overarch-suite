import { isEqual } from 'es-toolkit'

import type { SceneGraph } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { cloneVectorNetwork, copyWidthPoints } from '@open-pencil/scene-graph/copy'
import {
  transformVectorNetwork,
  vectorNetworksEqual
} from '@open-pencil/scene-graph/vector-network'

import type { EditorContext } from '#core/editor/types'
import { offeredTool } from '#core/editor/views'
import { vectorChangesFromPagePath } from '#core/vector'

import { createVectorEditHistory } from './history'
import { pathEditable } from './limits'
import { getLiveNetwork, setNodeEditNetwork } from './network'
import type {
  CommitNodeEdit,
  NodeEditExitOptions,
  NodeEditOptions,
  NodeEditState,
  VectorEditActionDeps
} from './types'

// Always read ctx.graph at call time: opening a file swaps the graph
// instance (editor.replaceGraph), so a captured reference goes stale.
//
// Edit-state geometry lives in page-absolute space, mapped through the node's
// full world matrix so nested, rotated, and flipped nodes edit correctly.
export function createVectorEditLifecycle(ctx: EditorContext, actions: VectorEditActionDeps) {
  function getNodeEditState() {
    return ctx.state.nodeEditState
  }

  /** The document the open path belongs to; a session never commits into another one. */
  let sessionGraph: SceneGraph | null = null

  /** Ends the session; a tool that only works on an open path gives way to Move with it. */
  function end() {
    ctx.state.nodeEditState = null
    sessionGraph = null
    ctx.setActiveTool(offeredTool(ctx.state, ctx.state.activeTool))
  }

  // A path whose layer is gone, by undo, a script, or another document, has nothing to edit.
  const close = () => {
    end()
    ctx.state.snapGuides = []
    ctx.requestRender()
  }
  ctx.onEditorEvent('node:deleted', (id) => {
    if (ctx.state.nodeEditState?.nodeId === id) close()
  })
  ctx.onEditorEvent('graph:replaced', () => {
    if (ctx.state.nodeEditState) close()
  })
  // Figma desktop 126: selecting another layer, such as in the layers panel, leaves vector edit
  // mode and keeps what was edited.
  ctx.onEditorEvent('selection:changed', (selectedIds) => {
    const es = ctx.state.nodeEditState
    if (!es || selectedIds.includes(es.nodeId)) return
    // Replacing the document clears the selection before it says so: drop the path, not commit it.
    if (ctx.graph !== sessionGraph) close()
    // A path the host keeps open keeps its layer selected while its page is shown; switching to
    // another page ends it, as the layer is no longer on the canvas.
    else if (es.keepOpen && ctx.graph.pageOf(es.nodeId) === ctx.state.currentPageId)
      actions.select([es.nodeId])
    else exitNodeEditMode(true, { release: true })
  })

  /** Takes the layer's path as the one committed, which the next change starts from. */
  function takeLayerAsCommitted(es: NodeEditState): boolean {
    const layer = ctx.graph.getNode(es.nodeId)
    if (layer?.type !== 'VECTOR' || !layer.vectorNetwork) return false
    es.origNetwork = cloneVectorNetwork(layer.vectorNetwork)
    es.origBounds = { x: layer.x, y: layer.y, width: layer.width, height: layer.height }
    es.origAbsNetwork = transformVectorNetwork(
      getWorldMatrix(layer, ctx.graph),
      layer.vectorNetwork
    )
    es.origWidthPoints = copyWidthPoints(layer.variableWidthPoints)
    return true
  }

  /** Shows the path last committed as the open one. */
  function showCommitted(es: NodeEditState) {
    setNodeEditNetwork(es, es.origAbsNetwork)
    es.widthPoints = copyWidthPoints(es.origWidthPoints)
  }

  const commitNodeEditChanges: CommitNodeEdit = (es, also = {}) => {
    es.changeStart = null
    const node = ctx.graph.getNode(es.nodeId)
    if (node?.type !== 'VECTOR') return

    // Session geometry only changes through explicit edits, so an exact
    // comparison detects a no-op session — skip it to keep undo clean.
    const pathKept = vectorNetworksEqual(getLiveNetwork(es), es.origAbsNetwork)
    const widthsKept = isEqual(es.widthPoints, es.origWidthPoints)
    if (pathKept && widthsKept && Object.keys(also).length === 0) return

    // Stroke outlines that came with a file show the widths it had.
    const widths = widthsKept
      ? {}
      : { variableWidthPoints: copyWidthPoints(es.widthPoints), strokeGeometry: [] }
    const changes = pathKept ? {} : vectorChangesFromPagePath(ctx.graph, node, getLiveNetwork(es))
    if (!changes) return
    actions.updateNodeWithUndo(node.id, { ...changes, ...widths, ...also }, 'Edit vector')
    // The open path takes the layer's own rounding, or the next commit would see a change nobody
    // made and record a second step for it.
    if (takeLayerAsCommitted(es)) showCommitted(es)
    ctx.requestRender()
  }

  const history = createVectorEditHistory(ctx, commitNodeEditChanges)

  const unedited = (es: NodeEditState) =>
    vectorNetworksEqual(getLiveNetwork(es), es.origAbsNetwork) &&
    isEqual(es.widthPoints, es.origWidthPoints)

  // Undo and redo change the layer, and the path open on it shows what they made of it. Indices
  // may no longer exist there, so nothing stays selected in it. So does a width profile chosen
  // in the panel, unless the path has edits of its own that wait to be committed.
  ctx.onEditorEvent('node:updated', (id, changes) => {
    const es = ctx.state.nodeEditState
    if (es?.nodeId !== id) return
    const widthsSet = 'variableWidthPoints' in changes
    if (ctx.undo.isReplaying ? !('vectorNetwork' in changes || widthsSet) : !widthsSet) return
    if (!ctx.undo.isReplaying && !unedited(es)) return
    if (!takeLayerAsCommitted(es)) return
    showCommitted(es)
    es.selectedWidthPoints = new Set()
    es.selectedVertexIndices = new Set()
    es.selectedSegmentIndices = new Set()
    es.selectedRegions = new Set()
    es.selectedHandles = new Set()
    es.hoveredHandleInfo = null
    ctx.requestRender()
  })

  /**
   * Opening and leaving a path are undo steps, as in Figma: undo past a session's first change
   * leaves it, and undo after leaving opens the path again. A path the host keeps open is the
   * host's to open and end, so it records neither.
   */
  function recordSession(label: string, nodeId: string, opens: boolean, options: NodeEditOptions) {
    if (options.keepOpen || ctx.undo.isReplaying) return
    const { showHandles } = options
    ctx.undo.push({
      label,
      changes: [{ kind: 'path-session', nodeId, opens, ...(showHandles ? { showHandles } : {}) }]
    })
  }

  ctx.handleUndoChange('path-session', ({ nodeId, opens, showHandles }, side) => {
    // The step that opened the session opens it again on redo; the one that left it, on undo.
    if ((side === 'after') === opens) {
      if (ctx.state.nodeEditState?.nodeId !== nodeId) openSession(nodeId, { showHandles })
    } else if (ctx.state.nodeEditState?.nodeId === nodeId && !ctx.state.nodeEditState.keepOpen) {
      // A path the host keeps open is the host's to end, so undo and redo leave it open.
      close()
    }
  })

  function enterNodeEditMode(nodeId: string, options: NodeEditOptions = {}) {
    if (openSession(nodeId, options)) recordSession('Enter path', nodeId, true, options)
  }

  function openSession(nodeId: string, options: NodeEditOptions): boolean {
    if (!pathEditable(ctx.graph, nodeId)) return false
    // The path already open stays as edited; another one is committed before this one opens.
    const open = ctx.state.nodeEditState
    if (open?.nodeId === nodeId) return false
    // A path the host keeps open stays the one being edited until the host releases it.
    if (open?.keepOpen) return false
    if (open) exitNodeEditMode(true)
    // A pen path in progress, maybe continuing this very layer, is committed before the session
    // takes the layer's geometry as its starting point.
    if (ctx.state.penState) actions.penCommit(false)
    // The layer as it stands now, with what the pen just committed.
    const layer = ctx.graph.getNode(nodeId)
    if (layer?.type !== 'VECTOR' || !layer.vectorNetwork) return false

    const world = getWorldMatrix(layer, ctx.graph)
    const absNetwork = transformVectorNetwork(world, layer.vectorNetwork)

    ctx.state.snapGuides = []
    sessionGraph = ctx.graph
    ctx.state.nodeEditState = {
      nodeId,
      keepOpen: options.keepOpen ?? false,
      showHandles: options.showHandles ?? 'near-selection',
      origNetwork: cloneVectorNetwork(layer.vectorNetwork),
      origBounds: { x: layer.x, y: layer.y, width: layer.width, height: layer.height },
      origAbsNetwork: cloneVectorNetwork(absNetwork),
      origWidthPoints: copyWidthPoints(layer.variableWidthPoints),
      widthPoints: copyWidthPoints(layer.variableWidthPoints),
      selectedWidthPoints: new Set(),
      vertices: absNetwork.vertices,
      segments: absNetwork.segments,
      regions: absNetwork.regions,
      changeStart: null,
      selectedVertexIndices: new Set(),
      selectedSegmentIndices: new Set(),
      draggedHandleInfo: null,
      selectedHandles: new Set(),
      hoveredHandleInfo: null,
      hoveredRegion: null,
      selectedRegions: new Set()
    }

    actions.select([nodeId])
    ctx.requestRender()
    return true
  }

  /**
   * Leaves vector edit mode, keeping the edit or putting the path back. A path the host keeps open
   * stays open unless `release` is given.
   */
  function exitNodeEditMode(commit: boolean, options: NodeEditExitOptions = {}) {
    const es = getNodeEditState()
    if (!es || (es.keepOpen && !options.release)) return
    ctx.state.snapGuides = []
    ctx.requestRender()

    const node = ctx.graph.getNode(es.nodeId)
    if (node?.type !== 'VECTOR') {
      end()
      ctx.requestRender()
      return
    }

    // Undo and redo leave the layer as their step had it, with nothing to commit or put back.
    const replaying = ctx.undo.isReplaying
    if (commit && !replaying) {
      commitNodeEditChanges(es)
    } else if (!replaying) {
      ctx.graph.updateNode(es.nodeId, {
        x: es.origBounds.x,
        y: es.origBounds.y,
        width: es.origBounds.width,
        height: es.origBounds.height,
        vectorNetwork: cloneVectorNetwork(es.origNetwork),
        variableWidthPoints: copyWidthPoints(es.origWidthPoints)
      })
    }

    end()
    // Drawn once the path is closed, as a frame playing in place waits for that to play on.
    ctx.requestRender()
    recordSession('Leave path', es.nodeId, false, es)
  }

  return {
    getNodeEditState,
    commitNodeEditChanges,
    enterNodeEditMode,
    exitNodeEditMode,
    history
  }
}
