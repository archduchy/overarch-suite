import { uniq } from 'es-toolkit/array'

import type { CanvasKit } from '@open-pencil/canvaskit'
import { SceneGraph } from '@open-pencil/scene-graph'
import type { Size } from '@open-pencil/scene-graph/primitives'

import { withOffscreenRenderer } from '#core/canvas/renderer/offscreen'
import { getCanvasKit } from '#core/canvaskit'
import { renderNodesToImage } from '#core/io/formats/raster'
import { Controls } from '#core/io/formats/roblox/convert/controls'
import { convertScreen } from '#core/io/formats/roblox/screen'
import { LEAST_READABLE_TEXT } from '#core/io/formats/roblox/settings'
import { prepareGraphFonts } from '#core/text/prepare'

import { DeviceCheck, type PreviewFinding } from './check'
import { robloxDevice } from './device'
import { PreviewSheet } from './draw'
import { layOutOnDevice } from './lay-out'

export { PREVIEW_DEVICES } from './device'
export type { PreviewFinding, PreviewProblem } from './check'

/** A small phone, one with a camera in its screen, and a tablet. */
export const USUAL_DEVICES = ['iPhone SE', 'iPhone 17', 'iPad mini 8.3']

export interface PreviewOptions {
  devices?: readonly string[]
  /** Holds phones and tablets upright rather than on their side. */
  upright?: boolean
  /** Lays the screen over the whole device, as a ScreenGui with IgnoreGuiInset. */
  whole?: boolean
  /** Whether Roblox's thumbstick and jump button are on the screen. */
  touchControls?: boolean
  /** Letters below this many pixels are too small. */
  leastText?: number
  /** The longest edge the picture may have. */
  longestEdge?: number
}

export interface DevicePreview {
  device: string
  screen: Size
  findings: PreviewFinding[]
}

export interface RobloxPreview {
  png: Uint8Array
  devices: DevicePreview[]
  missingFonts: string[]
}

/** Shows a screen on phones and tablets as Roblox would lay it out there, and what is wrong. */
export async function previewScreen(
  source: SceneGraph,
  nodeId: string,
  options: PreviewOptions = {},
  canvasKit?: CanvasKit
): Promise<RobloxPreview> {
  const {
    devices = USUAL_DEVICES,
    upright = false,
    whole = false,
    touchControls = true,
    leastText = LEAST_READABLE_TEXT,
    longestEdge = Infinity
  } = options
  const played = uniq(devices).map((name) => robloxDevice(name, upright, touchControls))
  const root = source.getNode(nodeId)
  if (!root || played.length === 0) throw new Error('A preview needs a layer and a device')
  const ck = canvasKit ?? (await getCanvasKit())
  const controls = new Controls(source, root)
  const screen = await convertScreen(source, nodeId, { scale: 1 }, ck)
  const draft = new SceneGraph()
  const page = draft.getPages()[0].id
  const sheet = new PreviewSheet(draft, page)
  const shown: DevicePreview[] = []
  for (const device of played) {
    const holder = sheet.addDevice(device)
    const at = { x: holder.x, y: holder.y }
    // Places are counted from the device's own corner.
    draft.updateNode(holder.id, { x: 0, y: 0 })
    const placed = await layOutOnDevice(draft, holder.id, screen, device, whole)
    const findings = new DeviceCheck(draft, placed, device, {
      design: source,
      controls,
      leastText
    }).run()
    draft.updateNode(holder.id, at)
    sheet.mark(holder, device, findings)
    shown.push({ device: device.name, screen: device.screen, findings })
  }
  const { issues } = await prepareGraphFonts(draft, [sheet.id])
  const { width, height } = draft.getNode(sheet.id) ?? { width: 1, height: 1 }
  const png = await withOffscreenRenderer(ck, async (renderer) => {
    await renderer.prepareForExport(draft, page, [sheet.id])
    return renderNodesToImage(ck, renderer, draft, page, [sheet.id], {
      scale: Math.min(1, longestEdge / Math.max(width, height)),
      format: 'PNG'
    })
  })
  if (!png) throw new Error('The preview could not be drawn here')
  return { png, devices: shown, missingFonts: uniq(issues.map(({ family }) => family)) }
}
