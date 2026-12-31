import { isEqual, memoize, noop, uniq } from 'es-toolkit'

import { parseFigmaClipboard } from '@open-pencil/fig/clipboard'
import { CommittedGraphEventError, type SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { attachedConnectors } from '@open-pencil/scene-graph/connectors'
import {
  getAxisAlignedBoundsInParent,
  getNodeLocalMatrix
} from '@open-pencil/scene-graph/coordinate'
import {
  instanceLayerId,
  isInstanceLayerId,
  keepUsedMainComponents,
  parseInstanceLayerId,
  usedMainComponents
} from '@open-pencil/scene-graph/instances'
import {
  instanceSwapLookup,
  remapInstanceOverrideState
} from '@open-pencil/scene-graph/instances/overrides'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'
import { mapLinkTargets, nameCopiedFlows } from '@open-pencil/scene-graph/prototype'
import { layerImageHashes } from '@open-pencil/scene-graph/transfer'
import { keepPastedBoundPaints, type AppliedBoundPaints } from '@open-pencil/scene-graph/variables'

import { prepareClipboardImport } from '#core/clipboard/fig-import'
import type { FigReaderDiagnostic } from '#core/kiwi/fig/session/options'
import { computeAllLayouts } from '#core/layout'

import { createClipboardAssetActions } from './clipboard/assets'
import { createClipboardCopyActions } from './clipboard/copy'
import type { ClipboardSnapshot } from './clipboard/copy'
import { importClipboardDependenciesWithUndo } from './clipboard/dependencies'
import { createClipboardExportActions } from './clipboard/export'
import { createClipboardFontActions } from './clipboard/fonts'
import { linkCopies, pairCopies, remapSwapValues } from './clipboard/links'
import { restoreCopiedClips } from './clipboard/media'
import { replaceTargetsWithCreated, selectedReplacementTargets } from './clipboard/paste/replace'
import {
  cycleSafePasteTarget,
  indexAboveCopied,
  indexAboveSelection,
  livePastedComponent,
  placeAtIndex,
  requestedPasteTarget,
  resolvePasteTarget
} from './clipboard/paste/target'
import {
  createClipboardPlacementActions,
  translateOnCanvas,
  type ClipboardPlacement
} from './clipboard/placement'
import { createClipboardSketchActions } from './clipboard/sketch'
import type { ClipboardNodeTree } from './clipboard/snapshot'
import { createClipboardWebActions } from './clipboard/web'
import { acceptsChildren, prepareSlotEdits } from './components/slots'
import { recordEdit } from './history/edit'
import { collectSubtrees } from './history/subtree'
import { stackIndex } from './structure/container-wrap'
import { fitEnclosingGroupsWithUndo } from './structure/group/bounds'
import type { EditorContext, EditorOptions } from './types'
import { pushCreatedSubtreesUndo } from './undo'

/** Where a pasted instance's copies go: the instance they came from, its new id, and its path. */
interface PasteScope {
  readonly source: string
  readonly owner: string
  readonly prefix: readonly string[]
}

type PasteOptions = {
  replaceSelection?: boolean
  /** Figma's Paste over selection: placed as Paste to replace places, the selection staying. */
  overSelection?: boolean
}

function pasteLabel(options: PasteOptions, targets: readonly SceneNode[]): string {
  if (targets.length === 0) return 'Paste'
  return options.overSelection ? 'Paste over selection' : 'Paste to replace'
}

/** Whether a copy of the component under `parentId` is an instance of it: anywhere but a set. */
function copiesAsInstance(graph: SceneGraph, componentId: string, parentId: string): boolean {
  return (
    graph.getNode(componentId)?.type === 'COMPONENT' &&
    graph.getNode(parentId)?.type !== 'COMPONENT_SET'
  )
}

/** A clipboard tree's layers, the root first. */
function clipboardLayers(tree: ClipboardNodeTree): ClipboardNodeTree[] {
  return [tree, ...(tree.children ?? []).flatMap(clipboardLayers)]
}

/**
 * A copy of the layer under the same parent, keeping its name as Figma does. A main component
 * outside a component set duplicates as an instance of itself.
 */
export function duplicateNode(
  ctx: Pick<EditorContext, 'graph'>,
  node: SceneNode,
  parentId: string,
  position: Vector
): SceneNode | null {
  if (copiesAsInstance(ctx.graph, node.id, parentId)) {
    return ctx.graph.createInstance(node.id, parentId, { name: node.name, ...position })
  }
  return ctx.graph.cloneTree(node.id, parentId, { name: node.name, ...position })
}

export function createClipboardActions(
  ctx: EditorContext,
  options?: Pick<EditorOptions, 'readVideoPoster'>,
  revealNodes: (nodeIds: readonly string[]) => void = noop
) {
  /** The last copies made by duplicating, each with the layer it copies. */
  let lastDuplicate: { graph: SceneGraph; sources: ReadonlyMap<string, string> } | null = null

  /** The layers pasted from each copy, by its placement, so the next paste goes beside them. */
  const pastedCopies = new WeakMap<ClipboardPlacement, Set<string>>()

  function rememberDuplicate(sources: ReadonlyMap<string, string>) {
    lastDuplicate = { graph: ctx.graph, sources }
  }

  /**
   * How far a copy has been moved from what it copies, when it came from the last duplicate:
   * Figma places the next copy the same distance on again.
   */
  function repeatedOffset(node: SceneNode): Vector | null {
    if (lastDuplicate?.graph !== ctx.graph) return null
    const sourceId = lastDuplicate.sources.get(node.id)
    const source = sourceId ? ctx.graph.getNode(sourceId) : undefined
    if (!source) return null
    const box = getAxisAlignedBoundsInParent([node], ctx.graph.rootId, ctx.graph)
    const from = getAxisAlignedBoundsInParent([source], ctx.graph.rootId, ctx.graph)
    const offset = { x: box.x - from.x, y: box.y - from.y }
    return offset.x === 0 && offset.y === 0 ? null : offset
  }

  /** Where layers stack in their parents, each parent's children read once. */
  function stackIndexes(): (node: SceneNode) => number {
    const indexIn = memoize((parentId: string) =>
      stackIndex(ctx.graph.getNode(parentId)?.childIds ?? [])
    )
    return (node) => indexIn(node.parentId ?? ctx.state.currentPageId)(node.id)
  }

  function duplicateSelected(selectedNodes: SceneNode[]) {
    // One undo step for the copies and any slot they claim.
    ctx.undo.runBatch('Duplicate', () => duplicateLayers(selectedNodes))
  }

  function duplicateLayers(selectedNodes: SceneNode[]) {
    const selectedSet = new Set(selectedNodes.map((n) => n.id))
    const indexOf = stackIndexes()
    // Copy in stacking order, not selection order, so the copies stack as their originals do.
    const topLevel = selectedNodes
      .filter((n) => !n.parentId || !selectedSet.has(n.parentId))
      .sort((a, b) => indexOf(a) - indexOf(b))
    const parents = topLevel.map((node) => node.parentId ?? ctx.state.currentPageId)
    if (!prepareSlotEdits(ctx, parents)) return
    recordEdit(ctx, { label: 'Duplicate', selection: 'restore' }, () =>
      duplicateInto(topLevel, parents)
    )
  }

  function duplicateInto(topLevel: readonly SceneNode[], parents: readonly string[]) {
    const newRootIds: string[] = []
    const indexOf = stackIndexes()
    // The topmost layer each parent's copies came from.
    const topSource = new Map<string, number>()

    const placed: Rect[] = []
    const copied: Array<[fromId: string, toId: string]> = []
    const sources = new Map<string, string>()
    // Read before any copy is made, since copying can relayout the originals.
    const offsets = topLevel.map(repeatedOffset)
    for (const [index, node] of topLevel.entries()) {
      const parentId = node.parentId ?? ctx.state.currentPageId
      const offset = offsets[index]
      const position =
        topLevel.length === 1 && !offset
          ? placementActions.duplicatePosition(node, placed)
          : { x: node.x, y: node.y }
      const clone = duplicateNode(ctx, node, parentId, position)
      if (!clone) continue
      if (offset) translateOnCanvas(ctx.graph, [clone.id], offset.x, offset.y)
      sources.set(clone.id, node.id)
      topSource.set(parentId, Math.max(topSource.get(parentId) ?? -1, indexOf(node)))
      placed.push(getAxisAlignedBoundsInParent([clone], parentId, ctx.graph))
      newRootIds.push(clone.id)
      copied.push([node.id, clone.id])
    }
    linkCopies(ctx.graph, copied)
    nameCopiedFlows(ctx.graph, newRootIds)

    // Figma stacks the copies directly above the topmost layer they copy, in their own order,
    // not on top of everything in the parent.
    const stacked = new Map<string, number>()
    const stacking = newRootIds.flatMap((id) => {
      const parentId = ctx.graph.getNode(id)?.parentId
      const top = parentId ? topSource.get(parentId) : undefined
      if (!parentId || top === undefined || top < 0) return []
      const index = stacked.get(parentId) ?? indexAboveCopied(ctx.graph, id, top)
      stacked.set(parentId, index + 1)
      return [{ id, parentId, index }]
    })
    for (const { id, parentId, index } of stacking) ctx.graph.insertChildAt(id, parentId, index)
    if (newRootIds.length === 0) return
    // A copy joins its parent's flow and a hugging parent resizes.
    ctx.runLayoutForParents(parents)
    ctx.setSelectedIds(new Set(newRootIds))
    rememberDuplicate(sources)
  }

  /** Records layers already created as a paste of its own, selecting them. */
  function pushCreatedNodesUndo(created: string[], prevSelection: Set<string>, label = 'Paste') {
    pushCreatedSubtreesUndo(ctx, label, created, prevSelection)
  }

  async function pasteSnapshot(
    snapshot: ClipboardSnapshot,
    cursorPos?: Vector,
    options: PasteOptions = {}
  ) {
    // Copy properties writes layers for Paste properties only, as in Figma.
    if (snapshot.properties) return
    let created: string[] = []
    ctx.undo.runBatch('Paste', () => {
      const sameDocument = snapshot.sourceRootId === ctx.graph.rootId
      const dependencies = importClipboardDependenciesWithUndo(ctx, snapshot)
      created = pasteOpenPencilNodes(
        dependencies.nodes,
        snapshot.placement,
        snapshot.images,
        // Records from another document name its variables and modes, not the pasted ones.
        sameDocument ? snapshot.appliedBoundPaints : new Map(),
        dependencies.componentDependencies,
        cursorPos,
        options,
        sameDocument
      )
    })
    await fontActions.loadFontsForNodes(created)
  }

  /**
   * Paste a Figma clipboard payload. Returns the records it skipped, as opening the file would
   * have reported them (`readerDiagnostics`), so a partial paste can be told from a whole one.
   */
  async function pasteFromHTML(
    html: string,
    cursorPos?: Vector,
    options: PasteOptions = {}
  ): Promise<readonly FigReaderDiagnostic[]> {
    let diagnostics: readonly FigReaderDiagnostic[] = []
    const figma = await parseFigmaClipboard(html)
    if (figma?.assetType === 'STYLE_PROPERTIES') return diagnostics
    if (figma) {
      // One undo step for the paste and any slot it claims.
      const pasted = ctx.undo.runBatch('Paste', () => {
        const replacementTargets =
          options.replaceSelection || options.overSelection ? selectedReplacementTargets(ctx) : []
        const pasteTarget = replacementTargets[0]?.parentId ?? resolvePasteTarget(ctx)
        if (!prepareSlotEdits(ctx, [pasteTarget])) return null
        const index = indexAboveSelection(ctx, pasteTarget)
        const operation = prepareClipboardImport(figma.nodes, ctx.graph, pasteTarget, figma.blobs)
        diagnostics = operation.diagnostics
        const label = pasteLabel(options, replacementTargets)
        return recordEdit(ctx, { label, selection: 'restore' }, () => {
          let deliveryError: CommittedGraphEventError | undefined
          try {
            operation.commit()
          } catch (error) {
            if (!(error instanceof CommittedGraphEventError)) throw error
            deliveryError = error
          }
          const created = operation.plan.rootIds
          if (created.length === 0) return null

          if (replacementTargets.length > 0) {
            // The clipboard holds each layer as drawn on its canvas, and the import keeps that as
            // the layer's transform in the target's frame: turn it back, as the in-app paste does.
            const copied = created.flatMap((id) => {
              const node = ctx.graph.getNode(id)
              return node ? [getNodeLocalMatrix(node)] : []
            })
            placementActions.keepCanvasTransforms(created, copied)
            replaceTargetsWithCreated(ctx, created, replacementTargets, options.overSelection)
          } else {
            placementActions.placeForeignPaste(created, pasteTarget, cursorPos)
            placeAtIndex(ctx.graph, created, pasteTarget, index)
            computeAllLayouts(ctx.graph, ctx.state.currentPageId)
            ctx.setSelectedIds(new Set(created))
          }
          return { created, deliveryError }
        })
      })
      if (!pasted) return diagnostics
      const { created, deliveryError } = pasted

      if (deliveryError) throw deliveryError
      restoreCopiedClips(ctx.graph, collectSubtrees(ctx.graph, created))
      await Promise.all([
        hydrateFigmaClipboardImages(figma.meta.fileKey, created),
        fontActions.loadFontsForNodes(created)
      ])
      ctx.requestRender()
    }
    return diagnostics
  }

  function pasteOpenPencilNodes(
    nodes: Array<ClipboardNodeTree>,
    placement: ClipboardPlacement,
    images: Map<string, Uint8Array>,
    applied: AppliedBoundPaints,
    dependencies: Array<ClipboardNodeTree> = [],
    cursorPos?: Vector,
    options: PasteOptions = {},
    sameDocument = false
  ) {
    const replacementTargets =
      options.replaceSelection || options.overSelection ? selectedReplacementTargets(ctx) : []
    for (const [hash, bytes] of images) ctx.graph.images.set(hash, bytes)

    const created: string[] = []
    // Layers of their own get new ids up front, so instances pasted before the components they
    // show still name the new component layers.
    const copiedIds = new Map<string, string>()
    const issued = new Set<string>()
    const allocate = (source: ClipboardNodeTree) => {
      if (!isInstanceLayerId(source.id)) copiedIds.set(source.id, ctx.graph.nextNodeId(issued))
      for (const child of source.children ?? []) allocate(child)
    }
    const remap = (id: string) => copiedIds.get(id) ?? id
    // A pasted instance swap value names a pasted component or one the document holds.
    const swapProperty = instanceSwapLookup(() => [
      ...[...dependencies, ...nodes].flatMap(clipboardLayers),
      ...ctx.graph.getAllNodes()
    ])
    // A component pasted as an instance of itself is what links to it and its layers go to.
    const instanceIds = new Map<string, string>()
    // A link to a layer left out keeps going there, or nowhere in a document without that layer.
    const target = (id: string) =>
      instanceIds.get(id) ??
      copiedIds.get(id) ??
      (sameDocument || ctx.graph.getNode(id) ? id : null)
    const references = (source: ClipboardNodeTree) => ({
      componentId: source.componentId && remap(source.componentId),
      interactions: mapLinkTargets(source.interactions, target),
      instanceOverrides: remapInstanceOverrideState(source.instanceOverrides, {
        node: remap,
        swapProperty,
        target,
        variable: (variableId) => variableId
      })
    })
    const pastedLayers: Array<[ClipboardNodeTree, string]> = []
    const createNodeTree = (
      source: ClipboardNodeTree,
      parentId: string,
      scope: PasteScope | null = null
    ) => {
      const { id: _id, childIds: _childIds, children = [], parentId: _parentId, ...rest } = source
      const address = parseInstanceLayerId(source.id)
      let id = copiedIds.get(source.id) ?? ctx.graph.nextNodeId(issued)
      let next = scope
      if (address && scope && scope.source === address.owner) {
        // A copy is renamed under the pasted instance, after the pasted component layers.
        id = instanceLayerId(scope.owner, address.path.slice(scope.prefix.length).map(remap))
      } else if (source.type === 'INSTANCE') {
        // A copy pasted without its instance is a layer of its own, and owns what it shows.
        next = { source: address?.owner ?? source.id, owner: id, prefix: address?.path ?? [] }
      }
      copiedIds.set(source.id, id)
      pastedLayers.push([source, id])
      ctx.graph.createNodeWithId(id, source.type, parentId, {
        ...structuredClone({ ...rest, ...remapSwapValues(source, remap, swapProperty) }),
        ...references(source),
        childIds: []
      })
      for (const child of children) createNodeTree(child, id, next)
      return id
    }

    const { requestedTarget, returningTo } = requestedPasteTarget(
      ctx,
      placement.sources.map((source) => source?.id ?? null),
      replacementTargets[0]?.parentId ?? null,
      !!cursorPos,
      new Set([
        ...(sameDocument ? nodes.map(({ id }) => id) : []),
        ...(pastedCopies.get(placement) ?? [])
      ])
    )
    // A main component of this document pastes as an instance of it, as it duplicates, so it
    // counts as a reference when the target is checked for cycles.
    const liveComponentIds = new Set(
      nodes.filter((node) => livePastedComponent(ctx.graph, node, sameDocument)).map(({ id }) => id)
    )
    const pasteTarget = cycleSafePasteTarget(
      ctx.graph,
      requestedTarget,
      [...nodes, ...dependencies],
      liveComponentIds
    )
    if (!prepareSlotEdits(ctx, [pasteTarget])) return created
    const index = indexAboveSelection(ctx, pasteTarget)
    const asInstances = new Set(
      [...liveComponentIds].filter((id) => copiesAsInstance(ctx.graph, id, pasteTarget))
    )
    for (const source of [...dependencies, ...nodes])
      if (!asInstances.has(source.id)) allocate(source)
    const label = pasteLabel(options, replacementTargets)
    return recordEdit(ctx, { label, selection: 'restore' }, () => {
      const dependencyRootIds: string[] = []
      for (const dependency of dependencies)
        dependencyRootIds.push(createNodeTree(dependency, ctx.state.currentPageId))
      for (const node of nodes) {
        // Figma shows the component as it is now, not as it was copied.
        const instance = asInstances.has(node.id)
          ? ctx.graph.createInstance(node.id, pasteTarget)
          : null
        if (instance) pairCopies(ctx.graph, node, instance.id, instanceIds)
        created.push(instance ? instance.id : createNodeTree(node, pasteTarget))
      }
      // A copy's id is known once its instance is pasted, so a layer pasted before it that names
      // it, such as an instance of a component copied inside another instance, names it now.
      for (const [source, id] of pastedLayers) {
        const node = ctx.graph.getNode(id)
        const resolved = references(source)
        if (
          node &&
          (node.componentId !== resolved.componentId ||
            !isEqual(node.interactions, resolved.interactions) ||
            !isEqual(node.instanceOverrides, resolved.instanceOverrides))
        )
          ctx.graph.updateNode(id, resolved)
      }
      keepPastedBoundPaints(ctx.graph, copiedIds, applied)
      if (created.length === 0) return created
      placementActions.keepCanvasTransforms(created, placement.transforms)

      if (replacementTargets.length > 0) {
        replaceTargetsWithCreated(ctx, created, replacementTargets, options.overSelection)
        return created
      }

      if (cursorPos) placementActions.centerNodesAtCanvasPoint(created, cursorPos)
      else if (returningTo === pasteTarget) placementActions.placeReturned(created)
      else placementActions.placePasted(created, placement, pasteTarget, requestedTarget)
      placeAtIndex(ctx.graph, created, pasteTarget, index)
      nameCopiedFlows(ctx.graph, created)
      computeAllLayouts(ctx.graph, ctx.state.currentPageId)
      ctx.setSelectedIds(new Set(created))
      pastedCopies.set(placement, new Set([...(pastedCopies.get(placement) ?? []), ...created]))
      return created
    })
  }

  function missingImageHashes(nodeIds: string[]) {
    const hashes = new Set<string>()
    for (const node of collectSubtrees(ctx.graph, nodeIds)) {
      for (const imageHash of layerImageHashes(node)) {
        if (!ctx.graph.images.has(imageHash)) {
          hashes.add(imageHash)
        }
      }
    }
    return [...hashes]
  }

  async function hydrateFigmaClipboardImages(fileKey: string, nodeIds: string[]) {
    const hashes = missingImageHashes(nodeIds)
    if (hashes.length === 0) return

    const resolver = ctx.resolveFigmaClipboardImages
    if (resolver) {
      try {
        const images = await resolver(fileKey, hashes)
        for (const hash of hashes) {
          const bytes = images.get(hash)
          if (bytes) ctx.graph.images.set(hash, bytes)
        }
      } catch (error) {
        console.warn('Failed to fetch Figma clipboard images', error)
      }
    }

    const missing = missingImageHashes(nodeIds).length
    if (missing > 0) {
      ctx.emitEditorEvent('clipboard:images-missing', {
        total: hashes.length,
        missing,
        fetchAttempted: Boolean(resolver)
      })
    }
  }

  function warnMissingImages(nodeIds: string[]) {
    return missingImageHashes(nodeIds).length > 0
  }

  /**
   * Deletes layers with their children as one undo step, skipping locked ones and, as in Figma,
   * layers of an instance outside its slots. Deleted layers leave the selection, and undo
   * restores the selection from before.
   */
  function deleteNodes(nodeIds: Iterable<string>, nextSelection?: ReadonlySet<string>) {
    // One undo step for the delete and any slot it claims.
    ctx.undo.runBatch('Delete', () => deleteLayers(nodeIds, nextSelection))
  }

  /** Whether a delete removes this layer: one that is unlocked and may leave its parent. */
  function deletable(id: string): boolean {
    const node = ctx.graph.getNode(id)
    if (!node || node.locked) return false
    return acceptsChildren(ctx, node.parentId ?? ctx.state.currentPageId)
  }

  function deleteLayers(nodeIds: Iterable<string>, nextSelection?: ReadonlySet<string>) {
    const requested = [...nodeIds].filter(deletable)
    // Connectors go with a layer they attach to, as in FigJam; one that stays keeps them, as does
    // a main component the delete keeps for its instances.
    const used = new Set(usedMainComponents(ctx.graph, requested).map((node) => node.id))
    const attached = attachedConnectors(ctx.graph, requested, used).map((node) => node.id)
    const entries: Array<{ id: string; parentId: string }> = []
    for (const id of uniq([...requested, ...attached])) {
      const node = ctx.graph.getNode(id)
      if (!node || !deletable(id)) continue
      entries.push({ id, parentId: node.parentId ?? ctx.state.currentPageId })
    }
    if (entries.length === 0) return
    const parentIds = entries.map((entry) => entry.parentId)
    prepareSlotEdits(ctx, parentIds)

    const prevSelection = [...ctx.state.selectedIds]
    // What stays selected leaves out the deleted layers, those kept for instances among them.
    const deletedIds = new Set(entries.map((entry) => entry.id))
    const survivors = prevSelection.filter(
      (id) => !ctx.graph.closest(id, (node) => deletedIds.has(node.id))
    )
    const selectionAfter = recordEdit(ctx, { label: 'Delete', selection: 'restore' }, () => {
      // A main component that instances elsewhere still use moves to the internal page instead.
      const kept = keepUsedMainComponents(ctx.graph, [...deletedIds])
      for (const { id } of entries) if (!kept.has(id)) ctx.graph.deleteNode(id)
      ctx.runLayoutForParents(parentIds)
      const after = nextSelection ?? new Set(survivors.filter((id) => ctx.graph.getNode(id)))
      ctx.setSelectedIds(new Set(after))
      return after
    })
    // Groups shrink to the layers left in them, and one left empty goes, in the same undo step,
    // which `deleteNodes` batches.
    fitEnclosingGroupsWithUndo(ctx, parentIds)
    ctx.setSelectedIds(new Set(selectionAfter))
  }

  function deleteSelected() {
    deleteNodes(ctx.state.selectedIds, new Set())
  }

  const copyActions = createClipboardCopyActions(ctx)
  const exportActions = createClipboardExportActions(ctx)
  const fontActions = createClipboardFontActions(ctx)
  const assetActions = createClipboardAssetActions(
    ctx,
    pushCreatedNodesUndo,
    options?.readVideoPoster
  )
  const placementActions = createClipboardPlacementActions(ctx, revealNodes)
  const webActions = createClipboardWebActions(ctx, {
    pushCreatedNodesUndo,
    loadFontsForNodes: fontActions.loadFontsForNodes
  })

  return {
    collectSubtrees,
    ...placementActions,
    ...fontActions,
    duplicateSelected,
    rememberDuplicate,
    duplicateNode: (node: SceneNode, parentId: string, position: Vector) =>
      duplicateNode(ctx, node, parentId, position),
    ...copyActions,
    pasteSnapshot,
    pasteFromHTML,
    warnMissingImages,
    deleteNodes,
    deleteSelected,
    ...assetActions,
    ...webActions,
    ...createClipboardSketchActions(),
    ...exportActions
  }
}
