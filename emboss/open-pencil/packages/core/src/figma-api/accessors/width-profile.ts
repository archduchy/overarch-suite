import * as v from 'valibot'

import type { SceneNode, VectorNetwork } from '@open-pencil/scene-graph'
import {
  canVaryWidth,
  drawnWidthProfile,
  MAX_SIDE_WIDTH,
  MAX_WIDTH_POINTS,
  profileWidthPoints,
  WIDTH_PROFILES,
  widthNetwork,
  widthPointChanges,
  widthPointsAlong,
  widthStops
} from '@open-pencil/scene-graph/stroke-widths'

import {
  raw,
  updateNode,
  type NodeProxyInternals,
  type ProxyThis
} from '#core/figma-api/accessors/utils'
import { finiteNumberSchema, unitIntervalSchema } from '#core/figma-api/schema'
import { parseFigma } from '#core/figma-api/validation'

const PROPERTY = 'variableWidthStrokeProperties'
const SETTER = `set_${PROPERTY}`

const widthPropertiesSchema = v.nullable(
  v.variant('widthProfile', [
    v.strictObject({ widthProfile: v.picklist(WIDTH_PROFILES) }),
    v.strictObject({
      widthProfile: v.literal('CUSTOM'),
      variableWidthPoints: v.pipe(
        v.array(
          v.strictObject({
            position: unitIntervalSchema,
            width: v.pipe(finiteNumberSchema, v.minValue(0), v.maxValue(2 * MAX_SIDE_WIDTH))
          })
        ),
        v.maxLength(MAX_WIDTH_POINTS)
      )
    })
  ])
)

/** Figma's `VariableWidthStrokeProperties`, as this API reads and takes it. */
export type FigmaVariableWidthStrokeProperties = NonNullable<
  v.InferOutput<typeof widthPropertiesSchema>
>

/** The path a layer's stroke changes width along; null for one that keeps its width. */
function varyingNetwork(node: SceneNode): VectorNetwork | null {
  const network = widthNetwork(node)
  return canVaryWidth(network) ? network : null
}

function readWidths(node: SceneNode): FigmaVariableWidthStrokeProperties | null {
  const network = varyingNetwork(node)
  if (!network) return null
  const { profile, flipped } = drawnWidthProfile(network, node.variableWidthPoints)
  // Figma names no direction, so a profile that runs the other way reads as its points.
  if (profile !== 'CUSTOM' && !flipped) return Object.freeze({ widthProfile: profile })
  const stops = widthStops(network, node.variableWidthPoints).find(({ length }) => length > 0) ?? []
  const points = stops.map(({ position, ascent, descent }) =>
    Object.freeze({ position, width: ascent + descent })
  )
  return Object.freeze({ widthProfile: 'CUSTOM', variableWidthPoints: points })
}

/** `variableWidthStrokeProperties`: how a layer's stroke changes width along its path. */
export function strokeWidthsAccessor(internals: NodeProxyInternals): PropertyDescriptor {
  return {
    get(this: ProxyThis): FigmaVariableWidthStrokeProperties | null {
      return readWidths(raw(this, internals))
    },
    set(this: ProxyThis, value: unknown) {
      const widths = parseFigma(widthPropertiesSchema, value, SETTER, PROPERTY)
      const node = raw(this, internals)
      const network = varyingNetwork(node)
      if (!network) {
        if (widths === null || widths.widthProfile === 'UNIFORM') {
          // Points a rounded shape does not draw go too, so that it stays even with sharp corners.
          if (node.variableWidthPoints.length > 0) {
            updateNode(this, internals, widthPointChanges(node, []))
          }
          return
        }
        throw new Error(
          `in ${SETTER}: Only a line, a vector whose path does not branch, or a whole shape without rounded corners or side weights can change its stroke's width`
        )
      }
      const points =
        widths?.widthProfile === 'CUSTOM'
          ? widthPointsAlong(network, widths.variableWidthPoints)
          : profileWidthPoints(network, widths?.widthProfile ?? 'UNIFORM')
      updateNode(this, internals, widthPointChanges(node, points))
    }
  }
}
