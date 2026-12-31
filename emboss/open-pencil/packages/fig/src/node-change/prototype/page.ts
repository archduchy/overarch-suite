import { isEqual } from 'es-toolkit/predicate'
import * as v from 'valibot'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { SceneNode } from '@open-pencil/scene-graph'
import { colorSchema } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { importPrototypeDevice, savedPrototypeDevice } from './device'

type PagePrototypeRecord = Partial<Pick<NodeChange, 'prototypeDevice' | 'prototypeBackgroundColor'>>

const channel = (value: number) => Math.min(1, Math.max(0, value))

/** The color a page's record has around its prototypes; null for none that can be read. */
function importPrototypeBackground(value: unknown): Color | null {
  const read = v.safeParse(colorSchema, value)
  if (!read.success) return null
  const { r, g, b, a } = read.output
  return { r: channel(r), g: channel(g), b: channel(b), a: channel(a) }
}

/** What a page's record says of how its prototypes play; nothing for any other layer's. */
export function importPagePrototype(
  nc: Pick<NodeChange, 'type'> & PagePrototypeRecord
): Pick<SceneNode, 'prototypeDevice' | 'prototypeBackground'> {
  if (nc.type !== 'CANVAS') return { prototypeDevice: null, prototypeBackground: null }
  return {
    prototypeDevice: importPrototypeDevice(nc.prototypeDevice),
    prototypeBackground: importPrototypeBackground(nc.prototypeBackgroundColor)
  }
}

/** The color a page is saved with: the one its file had while that still reads the same. */
function savedPrototypeBackground({
  prototypeBackground,
  source
}: Pick<SceneNode, 'prototypeBackground' | 'source'>): Color | null {
  const saved = v.safeParse(colorSchema, source.fig.rawNodeFields.prototypeBackgroundColor)
  if (saved.success && isEqual(importPrototypeBackground(saved.output), prototypeBackground))
    return saved.output
  return prototypeBackground && { ...prototypeBackground }
}

/** The fields of a page's record that say how its prototypes play. */
export function savedPagePrototype(page: SceneNode): PagePrototypeRecord {
  const record: PagePrototypeRecord = {}
  const device = savedPrototypeDevice(page)
  if (device) record.prototypeDevice = device
  const background = savedPrototypeBackground(page)
  if (background) record.prototypeBackgroundColor = background
  return record
}
