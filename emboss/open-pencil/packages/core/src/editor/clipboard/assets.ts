import { sumBy } from 'es-toolkit'
import { filename } from 'pathe/utils'

import type { Fill } from '@open-pencil/scene-graph'
import {
  computeImageHash,
  IMPORTABLE_RASTER_TYPES,
  isLottieFileName,
  isSVGFile
} from '@open-pencil/scene-graph/images'
import { isVideoFile, withImage, withVideo } from '@open-pencil/scene-graph/media'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { maxOf } from '@open-pencil/std/arrays'

import { TRANSPARENT } from '#core/constants'
import {
  checkMediaFileSize,
  MediaFileError,
  readVideoFile,
  type VideoPosterReader
} from '#core/editor/clipboard/media'
import {
  indexAboveSelection,
  parentLocalPoint,
  placeAtIndex,
  resolvePasteTarget
} from '#core/editor/clipboard/paste/target'
import type { EditorContext } from '#core/editor/types'
import { importLottie } from '#core/io/formats/lottie/import'
import { readLottieSource, type LottieSource } from '#core/io/formats/lottie/source'
import {
  createSVGNodesFromImport,
  isSVGMarkup,
  prepareSVGImport,
  svgImportFonts,
  type SVGImportData
} from '#core/io/formats/svg'
import { prepareSVGStyles } from '#core/io/formats/svg/styles/engine'
import { computeAllLayouts } from '#core/layout'

const IMAGE_MAX_DIMENSION = 4096
const ASSET_GAP = 20

interface PreparedRasterAsset {
  kind: 'raster'
  bytes: Uint8Array
  name: string
  width: number
  height: number
}

interface PreparedVideoAsset {
  kind: 'video'
  clip: Uint8Array
  poster: Uint8Array
  name: string
  width: number
  height: number
}

interface PreparedSVGAsset {
  kind: 'svg'
  data: SVGImportData
  /** A dropped file's name; pasted markup is named as Figma names it. */
  name?: string
  width: number
  height: number
}

interface PreparedLottieAsset {
  kind: 'lottie'
  source: LottieSource
  name: string
  width: number
  height: number
}

type PreparedAsset =
  | PreparedRasterAsset
  | PreparedVideoAsset
  | PreparedSVGAsset
  | PreparedLottieAsset

/** A paint to put an image or a video in. */
const EMPTY_FILL: Fill = { type: 'SOLID', color: TRANSPARENT, opacity: 1, visible: true }

/** A size scaled down to the largest a placed picture or video gets. */
function placedSize(width: number, height: number): { width: number; height: number } {
  const ratio = Math.min(1, IMAGE_MAX_DIMENSION / width, IMAGE_MAX_DIMENSION / height)
  return { width: Math.round(width * ratio), height: Math.round(height * ratio) }
}

/** The layer dropped files go into, and their place among its children, on top when not given. */
export interface FileDropTarget {
  parentId: string
  index?: number
}

type PushCreatedNodesUndo = (
  created: string[],
  previousSelection: Set<string>,
  label?: string
) => void

export function createClipboardAssetActions(
  ctx: EditorContext,
  pushCreatedNodesUndo: PushCreatedNodesUndo,
  readVideoPoster?: VideoPosterReader
) {
  function storeImage(bytes: Uint8Array): string {
    const hash = computeImageHash(bytes)
    ctx.graph.images.set(hash, bytes)
    return hash
  }

  /**
   * Stores a video file's clip and first frame for a paint to play (`withVideo`), and returns
   * their names; fails with a `MediaFileError` when the file is too large or cannot be played.
   */
  async function storeVideo(file: File): Promise<{ video: string; poster: string }> {
    const { clip, poster } = await readVideoFile(file, readVideoPoster)
    return { video: storeImage(clip), poster: storeImage(poster.image) }
  }

  function decodeImageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
    const ck = ctx.getCk()
    if (!ck) return null
    const skImg = ck.MakeImageFromEncoded(bytes)
    if (!skImg) return null
    const size = placedSize(skImg.width(), skImg.height())
    skImg.delete()
    return size
  }

  async function prepareAsset(file: File): Promise<PreparedAsset | null> {
    if (isSVGFile(file)) {
      const markup = await file.text()
      await prepareSVGStyles(markup)
      const data = prepareSVGImport(markup)
      return data
        ? {
            kind: 'svg',
            data,
            name: filename(file.name) || undefined,
            width: data.width,
            height: data.height
          }
        : null
    }
    if (isLottieFileName(file.name)) {
      const source = readLottieSource(new Uint8Array(await file.arrayBuffer()))
      return source
        ? {
            kind: 'lottie',
            source,
            name: filename(file.name) ?? file.name,
            width: source.width,
            height: source.height
          }
        : null
    }
    if (isVideoFile(file)) {
      const { clip, poster } = await readVideoFile(file, readVideoPoster)
      const size = placedSize(poster.width, poster.height)
      return { kind: 'video', clip, poster: poster.image, name: file.name, ...size }
    }
    if (!IMPORTABLE_RASTER_TYPES.has(file.type)) return null
    checkMediaFileSize(file)
    const bytes = new Uint8Array(await file.arrayBuffer())
    const dimensions = decodeImageDimensions(bytes)
    return dimensions ? { kind: 'raster', bytes, name: file.name, ...dimensions } : null
  }

  function mediaFill(asset: PreparedRasterAsset | PreparedVideoAsset): Fill {
    if (asset.kind === 'raster') return withImage(EMPTY_FILL, storeImage(asset.bytes), asset.bytes)
    return withVideo(EMPTY_FILL, storeImage(asset.clip), storeImage(asset.poster))
  }

  function createMediaNode(
    asset: PreparedRasterAsset | PreparedVideoAsset,
    parentId: string,
    x: number,
    y: number
  ): string {
    return ctx.graph.createNode('RECTANGLE', parentId, {
      name: filename(asset.name) ?? asset.name,
      x,
      y,
      width: asset.width,
      height: asset.height,
      fills: [mediaFill(asset)]
    }).id
  }

  function createAssetNode(
    asset: PreparedAsset,
    parentId: string,
    x: number,
    y: number
  ): string | undefined {
    if (asset.kind === 'raster' || asset.kind === 'video')
      return createMediaNode(asset, parentId, x, y)
    // A Lottie animation becomes layers that Motion plays, in a frame of its size.
    if (asset.kind === 'lottie')
      return importLottie(ctx.graph, parentId, asset.source.animation, {
        name: asset.name,
        x,
        y,
        source: asset.source
      }).nodeId
    return createSVGNodesFromImport(ctx.graph, parentId, asset.data, { name: asset.name, x, y })?.id
  }

  /** The drop's target, while it is still there: reading the files takes time. */
  function dropTarget(target: FileDropTarget | undefined): FileDropTarget {
    const given = target && ctx.graph.getNode(target.parentId) ? target : undefined
    if (given) return given
    const parentId = resolvePasteTarget(ctx)
    return { parentId, index: indexAboveSelection(ctx, parentId) }
  }

  function placeAssets(
    prepared: PreparedAsset[],
    { x: cx, y: cy }: Vector,
    label: string,
    target?: FileDropTarget
  ): boolean {
    if (prepared.length === 0) return false

    const previousSelection = new Set(ctx.state.selectedIds)
    const { parentId, index } = dropTarget(target)
    const center = parentLocalPoint(ctx, parentId, cx, cy)
    const totalWidth = sumBy(prepared, (asset) => asset.width) + ASSET_GAP * (prepared.length - 1)
    const maxHeight = maxOf(prepared.map((asset) => asset.height))
    let x = center.x - totalWidth / 2
    const y = center.y - maxHeight / 2
    const created: string[] = []

    try {
      for (const asset of prepared) {
        const id = createAssetNode(asset, parentId, x, y)
        if (id) created.push(id)
        x += asset.width + ASSET_GAP
      }
    } catch (error) {
      for (const id of created.reverse()) ctx.graph.deleteNode(id)
      throw error
    }

    if (created.length === 0) return false
    placeAtIndex(ctx.graph, created, parentId, index)
    computeAllLayouts(ctx.graph, ctx.state.currentPageId)
    ctx.setSelectedIds(new Set(created))
    pushCreatedNodesUndo(created, previousSelection, label)
    ctx.requestRender()
    return true
  }

  /** Load the fonts of imported SVG text, so it is measured and placed with them. */
  async function loadSVGFonts(assets: PreparedAsset[]) {
    const fonts = assets.flatMap((asset) =>
      asset.kind === 'svg' ? svgImportFonts(asset.data) : []
    )
    await Promise.all(
      fonts.map((font) => ctx.loadFont(font.family, font.style, font.characters).catch(() => null))
    )
  }

  /**
   * Places pictures, videos, SVG files, and Lottie animations around a point; false when none of
   * them could be read. They go into `target`, the frame a drop landed on, else where a paste
   * goes. A video or GIF that cannot be added is told in `files:rejected`.
   */
  async function placeFiles(
    files: File[],
    cx: number,
    cy: number,
    target?: FileDropTarget
  ): Promise<boolean> {
    const results = await Promise.all(
      files.map((file) =>
        prepareAsset(file).catch((error: unknown) => {
          if (error instanceof MediaFileError) return error
          throw error
        })
      )
    )
    const problems = results.filter((result) => result instanceof MediaFileError)
    if (problems.length > 0) ctx.emitEditorEvent('files:rejected', problems)
    const prepared = results.filter(
      (result): result is PreparedAsset => result !== null && !(result instanceof MediaFileError)
    )
    await loadSVGFonts(prepared)
    return placeAssets(prepared, { x: cx, y: cy }, 'Place files', target)
  }

  /** Paste SVG markup as layers, as Figma does; false when the text is not SVG. */
  async function pasteSVG(markup: string, cx: number, cy: number): Promise<boolean> {
    if (!isSVGMarkup(markup)) return false
    await prepareSVGStyles(markup)
    const data = prepareSVGImport(markup)
    if (!data) return false
    const asset: PreparedAsset = { kind: 'svg', data, width: data.width, height: data.height }
    await loadSVGFonts([asset])
    return placeAssets([asset], { x: cx, y: cy }, 'Paste SVG')
  }

  /**
   * Paste a Mermaid flowchart as FigJam shapes, sections, and connectors, laid out and centred on
   * the point; false when the text is not one.
   */
  async function pasteMermaid(text: string, cx: number, cy: number): Promise<boolean> {
    const { detectMermaidDiagram, parseFlowchart } = await import('@open-pencil/mermaid')
    if (!detectMermaidDiagram(text)) return false
    const chart = parseFlowchart(text)
    const { addFlowchart } = await import('#core/io/formats/mermaid')
    const previousSelection = new Set(ctx.state.selectedIds)
    const parentId = resolvePasteTarget(ctx)
    const index = indexAboveSelection(ctx, parentId)
    const { ids: created } = await addFlowchart(ctx.graph, parentId, chart, {
      center: parentLocalPoint(ctx, parentId, cx, cy)
    })
    if (created.length === 0) return false
    placeAtIndex(ctx.graph, created, parentId, index)
    ctx.runLayoutForParents([parentId])
    ctx.setSelectedIds(new Set(created))
    pushCreatedNodesUndo(created, previousSelection, 'Paste Mermaid')
    ctx.requestRender()
    return true
  }

  /** Places the pictures and videos among `files`, as a paste does. */
  function placeImageFiles(files: File[], cx: number, cy: number) {
    return placeFiles(
      files.filter((file) => IMPORTABLE_RASTER_TYPES.has(file.type) || isVideoFile(file)),
      cx,
      cy
    )
  }

  return { storeImage, storeVideo, placeFiles, placeImageFiles, pasteSVG, pasteMermaid }
}
