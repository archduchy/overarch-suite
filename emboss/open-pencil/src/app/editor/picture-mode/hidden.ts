import type { PictureSession } from '@open-pencil/core/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { toast } from '@/app/shell/ui'

import { pictureModeMessages } from './run'

/** The pictures whose person knows by now that a mask hides what they paint. */
const told = new WeakSet<PictureSession>()

/**
 * Says, once for an open picture, that a stroke cannot be seen because the layer's mask hides all
 * of it, as beside something that was cut out.
 */
export function tellHiddenStroke(session: PictureSession, points: readonly Vector[]): void {
  const settings = session.recipe?.mask
  if (session.part !== 'source' || !settings?.on || settings.density < 1) return
  if (told.has(session)) return
  const { mask } = session.recipes
  const inside = points
    .map(({ x, y }) => ({ x: Math.floor(x), y: Math.floor(y) }))
    .filter(({ x, y }) => x >= 0 && y >= 0 && x < session.width && y < session.height)
  if (!mask || inside.length === 0 || inside.some(({ x, y }) => mask.at(x, y) > 0)) return
  told.add(session)
  toast.info(pictureModeMessages().hiddenByMask)
}
