import { round } from 'es-toolkit/math'
import { fromUint8Array } from 'js-base64'
import * as v from 'valibot'

import type { Rect } from '@open-pencil/scene-graph/primitives'

import { graphOf } from '#core/figma-api/graph'
import { TALLEST_TEXT } from '#core/io/formats/roblox/fonts/wrap'
import type { PreviewFinding } from '#core/io/formats/roblox/preview'
import { defineTool, nodeNotFound, toolNumber } from '#core/tools/schema'
import { MAX_EXPORT_EDGE } from '#core/tools/vector/export'

const MOST_DEVICES = 6
const USUAL_EDGE = 1800

const roundedBox = ({ x, y, width, height }: Rect) => ({
  x: round(x, 1),
  y: round(y, 1),
  width: round(width, 1),
  height: round(height, 1)
})

const findingFacts = (
  { problem, id, name, box, textSize, other }: PreviewFinding,
  index: number
) => ({
  mark: index + 1,
  problem,
  id,
  name,
  box: roundedBox(box),
  ...(textSize !== undefined && { text_size: textSize }),
  ...(other && { over: other })
})

export const previewRobloxScreen = defineTool({
  name: 'preview_roblox_screen',
  description:
    'Show a screen on phones and tablets as Roblox would lay out its export there, with the camera, Roblox’s top bar, and the thumbstick and jump button marked. Returns a PNG, or writes it to path, and a report: for each device, every text and button that lies under one of these (camera, top_bar, thumbstick, jump_button), runs off_screen, has small_text under 9 pixels on that screen, or whose words overlap others (labels_overlap). mark is its number in the picture; box is in the device’s pixels. Text is set in the design’s fonts.',
  execution: { kind: 'async', mutation: 'none' },
  input: v.strictObject({
    id: v.pipe(v.string(), v.description('The screen: the frame you would export')),
    devices: v.optional(
      v.pipe(
        v.array(v.string()),
        v.minLength(1),
        v.maxLength(MOST_DEVICES),
        v.description(
          'Names as set_prototype_frames lists them, watches excepted; iPhone SE, iPhone 17, and iPad mini 8.3 by default'
        )
      )
    ),
    upright: v.optional(
      v.pipe(v.boolean(), v.description('Hold them upright; on their side by default')),
      false
    ),
    whole_screen: v.optional(
      v.pipe(
        v.boolean(),
        v.description(
          'Lay it over the whole screen, as a ScreenGui with IgnoreGuiInset, not in the area free of the bar and the edges where the export puts it'
        )
      ),
      false
    ),
    touch_controls: v.optional(
      v.pipe(
        v.boolean(),
        v.description('false for a menu shown while the thumbstick and jump button are hidden')
      ),
      true
    ),
    least_text: v.optional(
      toolNumber(
        v.pipe(
          v.number(),
          v.minValue(1),
          v.maxValue(TALLEST_TEXT),
          v.description('Report text smaller than this many pixels; 9 by default')
        )
      )
    ),
    max_edge: v.optional(
      toolNumber(
        v.pipe(
          v.number(),
          v.integer(),
          v.minValue(64),
          v.maxValue(MAX_EXPORT_EDGE),
          v.description('Longest edge of the picture in pixels; 1800 by default')
        )
      ),
      USUAL_EDGE
    ),
    path: v.optional(
      v.pipe(v.string(), v.description('Write the PNG here instead of returning it'))
    )
  }),
  execute: async (figma, args) => {
    const graph = graphOf(figma)
    if (!graph.getNode(args.id)) return nodeNotFound(args.id)
    const { previewScreen } = await import('#core/io/formats/roblox/preview')
    const { png, devices, missingFonts } = await previewScreen(graph, args.id, {
      devices: args.devices,
      upright: args.upright,
      whole: args.whole_screen,
      touchControls: args.touch_controls,
      leastText: args.least_text,
      longestEdge: args.max_edge
    })
    return {
      mimeType: 'image/png',
      base64: fromUint8Array(png),
      byteLength: png.length,
      devices: devices.map(({ device, screen, findings }) => ({
        device,
        ...screen,
        findings: findings.map(findingFacts)
      })),
      ...(missingFonts.length > 0 && { missing_fonts: missingFonts })
    }
  }
})
