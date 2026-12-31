import { difference } from 'es-toolkit/array'

import {
  assertRecordCount,
  bytesStream,
  checkedFigStream,
  encodeWholeMessage,
  figCheckpointRecords,
  figImageRoom,
  readStreamBytes,
  renameFigArchive,
  streamFigArchive,
  type FigLeftOutValue,
  type FigSlotContent,
  type FigUnreadVariable,
  type NoteLeftOut
} from '@open-pencil/fig'
import {
  dropBrokenRecipes,
  isUnusedDeletedComponent,
  placeKeyframeTracks,
  placeSlotContent,
  type FigBlobTable,
  type FigNodeChangeExportRuntime,
  sceneNodeToKiwi,
  shownPictures
} from '@open-pencil/fig/node-change'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { readComments } from '@open-pencil/scene-graph/comments'
import { prepareImages, UnreadableImageError } from '@open-pencil/scene-graph/images'
import { fractionalPosition } from '@open-pencil/scene-graph/order-keys'
import { hasForgotten } from '@open-pencil/scene-graph/pictures'
import type { GUID } from '@open-pencil/scene-graph/primitives'
import { appendAll } from '@open-pencil/std/arrays'
import { isMemoryShortage } from '@open-pencil/std/errors'

import { followStyleEditsInCopy } from '#core/figma-api/styles/loaded'
import { figCompressionLevel } from '#core/io/formats/fig/compression'
import { cloneSceneGraphForFigExport } from '#core/kiwi/fig/parse/transfer'
import { figArchive } from '#core/kiwi/fig/session/archive/access'
import { hasPendingReaderPages, readerCheckpoint } from '#core/kiwi/fig/session/document-state'
import { originalFigArchive } from '#core/kiwi/fig/session/original-archive'

import { hasClippedPictures } from './clipped'
import { compressFigCanvas } from './compress'
import { entryHash, imagesThatFit, namedImages } from './images'
import { tellLeftOut } from './left-out'
import type { FigFileExtrasOptions } from './options'
import { archiveImagesNamedForFigma, writePatchedFigFile } from './patch'
import { picturesToWrite } from './pictures'
import {
  hasStructureFaults,
  hasTreeFaults,
  repairShapes,
  repairLayers,
  repairStructure,
  repairTree
} from './repair'
import { limitedShaping, withFigExportRuntime } from './runtime'
import { exportSchema } from './schema'
import {
  figExportRecordOptions,
  type FigExportSetup,
  figFileExtras,
  type KiwiNodeChange,
  prepareFigExport,
  writePageMeasurements
} from './setup'
import { savedSlotContentFor } from './slot-content'
import {
  noteStorableSources,
  replaceMissingParts,
  storableSources,
  type StorableSources
} from './storable'
import {
  loadAllPages,
  loadInternalPages,
  loadReadablePages,
  unreadPageRecords,
  type UnreadPages
} from './unread-pages'
import { appendVariableNodeChanges, sequentialPositions, assignSharedStyleGuids } from './variables'

type InternalResourceContext = FigExportSetup & {
  nodeChanges: KiwiNodeChange[]
  /** Variable records of the opened file the document never read, written back as they are. */
  unreadVariables: readonly FigUnreadVariable[]
  noteLeftOut: NoteLeftOut
}

/**
 * Children already written under a canvas. Shared styles, variables and the canvas's own
 * layers all append to the internal canvas from separate passes, so each continues this
 * count rather than numbering from zero and handing siblings the same order key.
 */
function countCanvasChildren(changes: readonly NodeChange[], canvas: GUID): number {
  let count = 0
  for (const change of changes) {
    const parent = change.parentIndex?.guid
    if (parent?.sessionID === canvas.sessionID && parent.localID === canvas.localID) count++
  }
  return count
}

function appendInternalResources(context: InternalResourceContext): void {
  const { graph, internalCanvasGuid, nodeChanges } = context
  if (!internalCanvasGuid) return
  const written = countCanvasChildren(nodeChanges, internalCanvasGuid)
  const sharedStyleNodes = [...graph.nodes.values()].filter((node) => node.sharedStyleType !== null)
  assignSharedStyleGuids(
    sharedStyleNodes,
    context.localIdCounter,
    context.nodeIdToGuid,
    context.assignedGuidValues
  )
  for (let index = 0; index < sharedStyleNodes.length; index++) {
    appendAll(
      nodeChanges,
      sceneNodeToKiwi(
        sharedStyleNodes[index],
        internalCanvasGuid,
        written + index,
        context.localIdCounter,
        graph,
        context.blobs,
        {
          nodeIdToGuid: context.nodeIdToGuid,
          fontDigestMap: context.fontDigestMap,
          varIdToGuid: context.varIdToGuid,
          collectionIdToGuid: context.collectionIdToGuid,
          assignedGuidValues: context.assignedGuidValues,
          componentPropertyDefinitionsById: context.componentPropertyDefinitionsById,
          modeIdToGuid: context.modeIdToGuid,
          propertyIdToGuid: context.propertyIdToGuid,
          propertyCopyGuids: context.propertyCopyGuids,
          pluginDataOverrides: context.pluginDataOverrides,
          noteLeftOut: context.noteLeftOut,
          runtime: context.runtime
        }
      )
    )
  }
  if (graph.variableCollections.size > 0 || context.unreadVariables.length > 0) {
    appendVariableNodeChanges(
      graph,
      nodeChanges,
      internalCanvasGuid,
      context.varIdToGuid,
      context.modeIdToGuid,
      sequentialPositions(written + sharedStyleNodes.length),
      context.unreadVariables,
      context.collectionIdToGuid,
      context.noteLeftOut
    )
  }
}

/**
 * `sourceGraph` as a `.fig`, written as the stream's reader asks for it. A document opened from an
 * archive and left unchanged is that archive, with only its `meta.json` renamed when
 * `documentName` differs from the name it records; a changed one is that archive with its changed
 * records patched in. The document data is encoded and compressed before this returns, and the
 * images then pass through as views, so the archive is never held whole. A written archive that
 * turns out incomplete fails at the stream's end, before its reader puts it in place of a file. A
 * write that runs out of memory fails: nothing in the document is at fault, and one without some
 * of it is no save. So does one without the pixels of a picture painted here.
 */
export async function exportFigFileStream(
  sourceGraph: SceneGraph,
  options: FigFileExtrasOptions = {}
): Promise<ReadableStream<Uint8Array>> {
  try {
    return await exportDocument(sourceGraph, options)
  } catch (error) {
    if (isMemoryShortage(error) || error instanceof UnreadableImageError) throw error
    // Checking every layer costs as much as writing it, so only a save that failed does.
    return exportRepairedFigFile(sourceGraph, options, error)
  }
}

/** How often a file is begun again when undo showed other pictures while it was being made. */
const PICTURE_TRIES = 3

async function exportDocument(
  sourceGraph: SceneGraph,
  options: FigFileExtrasOptions
): Promise<ReadableStream<Uint8Array>> {
  for (let left = PICTURE_TRIES - 1; ; left--) {
    // oxlint-disable-next-line no-await-in-loop -- each try begins once the one before it failed
    await prepareImages(sourceGraph.images)
    try {
      // oxlint-disable-next-line no-await-in-loop -- as above
      return await exportPrepared(sourceGraph, options)
    } catch (error) {
      if (left === 0 || !(error instanceof UnreadableImageError)) throw error
    }
  }
}

async function exportPrepared(
  sourceGraph: SceneGraph,
  options: FigFileExtrasOptions
): Promise<ReadableStream<Uint8Array>> {
  // An archive whose images Figma cannot read is written whole rather than reused.
  const reuseArchive = await archiveImagesNamedForFigma(sourceGraph)
  // The document's comments may be in the opened archive, and this write leaves them out.
  const dropsComments = !!options.withoutComments && readComments(sourceGraph).length > 0
  // The opened archive has the pictures a clean copy, or one that forgot some, goes without.
  const isChosen = options.onCleaned !== undefined || hasForgotten(sourceGraph.images)
  // A read that left out an instance whose component would contain itself changed the document,
  // and the archive still holds that instance.
  const repairedLoops = (readerCheckpoint(sourceGraph)?.droppedRecordIds?.length ?? 0) > 0
  const originalArchive =
    reuseArchive && !isChosen && !dropsComments && !repairedLoops
      ? await originalFigArchive(sourceGraph)
      : null
  if (originalArchive) {
    const reused = options.documentName
      ? renameFigArchive(originalArchive, options.documentName)
      : bytesStream(originalArchive)
    if (reused) return reused
  }
  // A layer a Shader effect draws is written with its frame standing in for it, and a patch keeps
  // the archive's records of the frames written last time, so such a document is written whole. So
  // is one with a clipped picture, which any change of the layer below it changes.
  const patches =
    reuseArchive && !isChosen && !hasShaderEffects(sourceGraph) && !hasClippedPictures(sourceGraph)
  const written = await withFigExportRuntime(
    sourceGraph,
    options.ck,
    async (runtime) =>
      (patches ? await writePatchedFigFile(sourceGraph, limitedShaping(runtime), options) : null) ??
      writeFigFile(sourceGraph, runtime, options),
    options.withoutGlyphs
  )
  return checkedFigStream(written)
}

/**
 * Writes the document without the values no file can hold, which someone else's edit can leave,
 * once writing it as it is threw `failure`. Every layer is kept, with the rest of its values. The
 * work is done on a copy: the document only drops what its layers keep of their files and no save
 * can write, so the next save does not meet it again, and not before this one succeeded.
 */
async function exportRepairedFigFile(
  sourceGraph: SceneGraph,
  options: FigFileExtrasOptions,
  failure: unknown
): Promise<ReadableStream<Uint8Array>> {
  await initCodec()
  await prepareImages(sourceGraph.images)
  const leftOut: FigLeftOutValue[] = []
  const noteLeftOut: NoteLeftOut = (value) => leftOut.push(value)
  const replaced = replaceMissingParts(sourceGraph, noteLeftOut)
  const storable = storableSources(sourceGraph)
  noteStorableSources(sourceGraph, storable, noteLeftOut)
  const repairs: FigRepair = {
    sources: storable,
    repaired: replaced || storable.size > 0,
    leftOut
  }
  const written = await withFigExportRuntime(
    sourceGraph,
    options.ck,
    async (runtime) => writeFigFile(sourceGraph, runtime, options, repairs),
    options.withoutGlyphs
  ).catch((error: unknown) => {
    if (isMemoryShortage(error) || error instanceof UnreadableImageError) throw error
    console.error('[.fig] Could not save the document without the values at fault:', error)
    throw failure
  })
  // Nothing the document holds was at fault, so neither is it what a save should work around.
  if (!repairs.repaired) throw failure
  for (const [id, { from, to }] of storable) {
    const node = sourceGraph.getNode(id)
    if (node?.source === from) node.source = to
  }
  tellLeftOut(leftOut, options)
  return checkedFigStream(written)
}

function hasShaderEffects(graph: SceneGraph): boolean {
  for (const node of graph.nodes.values())
    if (node.effects.some((effect) => effect.type === 'SHADER' && effect.shader)) return true
  return false
}

/** `exportFigFileStream` read into one buffer, for callers that need the whole file. */
export async function exportFigFile(
  sourceGraph: SceneGraph,
  options: FigFileExtrasOptions = {}
): Promise<Uint8Array> {
  return readStreamBytes(await exportFigFileStream(sourceGraph, options))
}

/** How a document that cannot be written as it is becomes one that can. */
interface FigRepair {
  readonly sources: StorableSources
  /** Whether the document held anything to repair. */
  repaired: boolean
  /** What the repairs and the write after them left out. */
  readonly leftOut: FigLeftOutValue[]
}

/** A copy of the document to load pages into, with its layers in a tree and what `repairs` holds. */
function copyToWrite(
  sourceGraph: SceneGraph,
  repairs: FigRepair | undefined,
  noteLeftOut: NoteLeftOut
): SceneGraph {
  const graph = cloneSceneGraphForFigExport(sourceGraph)
  if (hasTreeFaults(sourceGraph)) {
    repairTree(graph)
    if (repairs) repairs.repaired = true
  }
  for (const [id, { to }] of repairs?.sources ?? []) {
    const node = graph.getNode(id)
    if (node) node.source = to
  }
  if (repairs && repairShapes(graph, noteLeftOut)) repairs.repaired = true
  return graph
}

/** The document as a whole write reads it, and where the reader of its archive stands. */
async function documentToWrite(
  sourceGraph: SceneGraph,
  runtime: FigNodeChangeExportRuntime,
  repairs: FigRepair | undefined,
  noteLeftOut: NoteLeftOut
) {
  // The export reads the document itself and writes nothing to it. Only pages still in the
  // archive need a copy, which they load into instead of the document, and so do repairs.
  let graph = sourceGraph
  let checkpoint = readerCheckpoint(sourceGraph)
  let unread: UnreadPages | undefined
  const isTreeBroken = hasTreeFaults(sourceGraph)
  if (repairs || isTreeBroken || hasPendingReaderPages(sourceGraph)) {
    const copied = () => copyToWrite(sourceGraph, repairs, noteLeftOut)
    const loaded = repairs
      ? await loadReadablePages(sourceGraph, copied)
      : loadAllPages(sourceGraph, copied())
    graph = loaded.graph
    checkpoint = loaded.checkpoint ?? checkpoint
    unread = loaded.unread
    if (repairs && unread) repairs.repaired = true
    followStyleEditsInCopy(sourceGraph, graph)
  }
  if (repairs) {
    if (await repairLayers(graph, limitedShaping(runtime), noteLeftOut)) repairs.repaired = true
  } else if (hasStructureFaults(graph)) {
    if (graph === sourceGraph) graph = cloneSceneGraphForFigExport(sourceGraph)
    repairStructure(graph, noteLeftOut)
  }
  return { graph, checkpoint, unread }
}

/** Adds the records of every page's layers, the internal canvas first. */
function appendLayers(
  { graph, canvasEntries, localIdCounter, blobs }: FigExportSetup,
  nodeChanges: KiwiNodeChange[],
  recordOptions: Parameters<typeof sceneNodeToKiwi>[6]
): void {
  const orderedCanvasEntries = [
    ...canvasEntries.filter((entry) => entry.page.internalOnly),
    ...canvasEntries.filter((entry) => !entry.page.internalOnly)
  ]
  for (const { page, canvasGuid } of orderedCanvasEntries) {
    const children = graph
      .getChildren(page.id)
      .filter(
        (child) =>
          !child.internalOnly &&
          child.sharedStyleType === null &&
          !isUnusedDeletedComponent(graph, child)
      )
    const base = countCanvasChildren(nodeChanges, canvasGuid)
    for (let i = 0; i < children.length; i++) {
      appendAll(
        nodeChanges,
        sceneNodeToKiwi(
          children[i],
          canvasGuid,
          base + i,
          localIdCounter,
          graph,
          blobs,
          recordOptions
        )
      )
    }
  }
}

/** Adds the records a file keeps on its internal page: what slots hold, and keyframes. */
function appendInternalRecords(
  nodeChanges: KiwiNodeChange[],
  canvasGuid: GUID,
  records: { slotContent: KiwiNodeChange[]; keyframes: KiwiNodeChange[] },
  saved: { content: FigSlotContent | undefined; blobs: FigBlobTable }
): void {
  const { slotContent, keyframes } = records
  const first = countCanvasChildren(nodeChanges, canvasGuid)
  placeSlotContent(slotContent, canvasGuid, first, fractionalPosition)
  appendAll(nodeChanges, slotContent)
  let next = first + slotContent.filter((record) => record.isSlotContent).length
  const position = () => fractionalPosition(next++)
  const content = saved.content ?? { records: [], blobs: [] }
  appendAll(
    nodeChanges,
    savedSlotContentFor(nodeChanges, content, canvasGuid, position, saved.blobs)
  )
  placeKeyframeTracks(
    keyframes,
    canvasGuid,
    countCanvasChildren(nodeChanges, canvasGuid),
    fractionalPosition
  )
  appendAll(nodeChanges, keyframes)
}

/** The records of the pages nobody could read, as the opened archive has them. */
function recordsOfUnreadPages(
  unread: UnreadPages,
  { canvasEntries, blobs }: FigExportSetup,
  nodeChanges: KiwiNodeChange[],
  records: ReadonlyMap<string, string> | undefined
): NodeChange[] {
  const canvases = new Map(canvasEntries.map((entry) => [entry.page.id, entry.canvasGuid]))
  const canvasOf = (guid: string) => canvases.get(records?.get(guid) ?? '')
  return unreadPageRecords(unread, nodeChanges, canvasOf, blobs)
}

function fileMessage(nodeChanges: KiwiNodeChange[], { blobs }: FigBlobTable) {
  const message: Record<string, unknown> = {
    type: 'NODE_CHANGES',
    sessionID: 0,
    ackID: 0,
    nodeChanges
  }
  if (blobs.length > 0) message.blobs = blobs.map((bytes) => ({ bytes }))
  return message
}

/**
 * The document to write. A clean copy looks at every picture before it writes anything, while the
 * person can go on changing theirs, so it has one of its own.
 */
const graphFor = (source: SceneGraph, graph: SceneGraph, { onCleaned }: FigFileExtrasOptions) =>
  onCleaned && graph === source ? cloneSceneGraphForFigExport(source) : graph

async function writeFigFile(
  sourceGraph: SceneGraph,
  runtime: FigNodeChangeExportRuntime,
  options: FigFileExtrasOptions,
  repairs?: FigRepair
): Promise<ReadableStream<Uint8Array>> {
  await initCodec()
  loadInternalPages(sourceGraph)
  const leftOut = repairs?.leftOut ?? []
  const noteLeftOut: NoteLeftOut = (value) => leftOut.push(value)
  const written = await documentToWrite(sourceGraph, runtime, repairs, noteLeftOut)
  const { checkpoint, unread } = written
  const graph = graphFor(sourceGraph, written.graph, options)
  const archived = await figArchive(sourceGraph)?.info()
  /** The layer each record read from the file became. */
  const records = checkpoint && figCheckpointRecords(checkpoint)
  const pictures = await picturesToWrite(graph, options, unread)
  const setup = await prepareFigExport(graph, limitedShaping(runtime), {
    clippedPictures: pictures.clipped,
    withoutComments: options.withoutComments,
    // Records read from the file keep their GUIDs, slot content among them, and new ones start
    // past every GUID the file holds.
    recordOwners: records,
    nextLocalId: archived?.nextLocalId,
    archiveRecordIds: unread && archived?.recordIds,
    unreadVariables: archived?.unreadVariables
  })
  const { compiled, schemaDeflated } = exportSchema(graph)
  const { canvasEntries, internalCanvasGuid, blobs } = setup
  const nodeChanges: KiwiNodeChange[] = [setup.documentNc]
  for (const entry of canvasEntries) nodeChanges.push(entry.canvasNc)

  appendInternalResources({
    ...setup,
    nodeChanges,
    unreadVariables: archived?.unreadVariables ?? [],
    noteLeftOut
  })

  const slotContentRecords: KiwiNodeChange[] = []
  const keyframeRecords: KiwiNodeChange[] = []
  appendLayers(setup, nodeChanges, {
    ...figExportRecordOptions(setup),
    slotContentRecords,
    keyframeRecords,
    noteLeftOut
  })
  writePageMeasurements(setup)
  const unreadRecords = unread ? recordsOfUnreadPages(unread, setup, nodeChanges, records) : []
  appendAll(nodeChanges, unreadRecords)
  if (internalCanvasGuid) {
    appendInternalRecords(
      nodeChanges,
      internalCanvasGuid,
      { slotContent: slotContentRecords, keyframes: keyframeRecords },
      { content: archived?.slotContent, blobs }
    )
  }

  const msg = fileMessage(nodeChanges, blobs)
  const { images, imageNames } = namedImages(sourceGraph, graph, nodeChanges, pictures.made)
  const cleaned = pictures.clean(nodeChanges, imageNames, unreadRecords)
  const encoded = (left: FigLeftOutValue[]) => {
    const kiwiData = encodeWholeMessage(compiled, msg, left)
    assertRecordCount(compiled, kiwiData, nodeChanges.length)
    return compressFigCanvas({
      schemaDeflated,
      kiwiData,
      figKiwiVersion: graph.figKiwiVersion ?? undefined,
      compressionLevel: figCompressionLevel(graph),
      kind: graph.documentKind
    })
  }
  const extras = await figFileExtras(graph, images, imageNames, options)
  extras.images = cleaned(extras.images)
  let canvasFig = await encoded(leftOut)
  const { thumbnailPNG, metaJSON } = extras
  const fitting = imagesThatFit(graph, extras.images, {
    usedNames: imageNames.values(),
    shownNames: shownPictures(nodeChanges),
    room: figImageRoom({ canvasFig, thumbnailPNG, metaJSON }),
    noteLeftOut
  })
  if (fitting !== extras.images) {
    // A picture clipped for the file takes room the whole one needs more.
    if (pictures.clipped.size > 0)
      return writeFigFile(sourceGraph, runtime, { ...options, drawClipped: null }, repairs)
    if (repairs) repairs.repaired = true
    const gone = new Set(difference(extras.images, fitting).map(entryHash))
    // A recipe that lost a picture could make nothing any more, so it goes as a whole.
    if (dropBrokenRecipes(nodeChanges, (name) => !gone.has(name))) canvasFig = await encoded([])
  }
  // A repaired save can still be found not to have been needed, which its caller tells.
  if (!repairs) tellLeftOut(leftOut, options)
  return streamFigArchive({ canvasFig, thumbnailPNG, metaJSON, images: fitting })
}

export type { FigFileExtrasOptions }
