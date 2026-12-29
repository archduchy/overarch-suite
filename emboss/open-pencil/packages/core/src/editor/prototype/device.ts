import { isEqual } from 'es-toolkit/predicate'
import * as v from 'valibot'

import type { Color } from '@open-pencil/scene-graph/primitives'
import {
  prototypeBackgroundSchema,
  prototypeDeviceSchema,
  type PrototypeDevice
} from '@open-pencil/scene-graph/prototype'

import { recordEdit } from '#core/editor/history/edit'
import type { EditorContext } from '#core/editor/types'

/** What the current page's prototypes play on and before, as the Prototype tab sets it. */
export function createPrototypeDeviceActions(ctx: EditorContext) {
  /** Sets the current page's device, or none with null, as one undo step; an odd one is refused. */
  function setPrototypeDevice(device: PrototypeDevice | null): boolean {
    const page = ctx.graph.getNode(ctx.state.currentPageId)
    if (!page || isEqual(page.prototypeDevice, device)) return false
    if (device && !v.is(prototypeDeviceSchema, device)) return false
    recordEdit(ctx, { label: 'Set prototype device', selection: 'keep' }, () => {
      ctx.graph.updateNode(page.id, { prototypeDevice: structuredClone(device) })
    })
    ctx.requestRender()
    return true
  }

  /** Sets the color around the current page's prototypes, or black with null, as one undo step. */
  function setPrototypeBackground(color: Color | null): boolean {
    const page = ctx.graph.getNode(ctx.state.currentPageId)
    if (!page || isEqual(page.prototypeBackground, color)) return false
    if (color && !v.is(prototypeBackgroundSchema, color)) return false
    recordEdit(ctx, { label: 'Set prototype background', selection: 'keep' }, () => {
      ctx.graph.updateNode(page.id, { prototypeBackground: color && { ...color } })
    })
    ctx.requestRender()
    return true
  }

  return { setPrototypeDevice, setPrototypeBackground }
}
