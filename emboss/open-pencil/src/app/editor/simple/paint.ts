import type { Fill } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'
import type { OkHCLControls } from '@open-pencil/vue/controls/color-model'

/**
 * A paint has one opacity to a beginner: the one in its row. The document keeps a second in the
 * color itself, so the picker is handed the color at the paint's own opacity.
 */
interface Paint {
  color: Color
  opacity: number
}

/**
 * How opaque the paint is drawn. A shape draws the paint's opacity alone; a text draws the color's
 * own along with it, and the full editor's picker writes both.
 */
export function drawnOpacity({ color, opacity }: Paint, text: boolean): number {
  return text ? color.a * opacity : opacity
}

/** What gives the paint this opacity as it is drawn. */
export function withDrawnOpacity({ color }: Paint, opacity: number, text: boolean) {
  return text ? { opacity, color: { ...color, a: 1 } } : { opacity }
}

/** Less than the smallest step of the opacity slider, so that rounding is not taken for a change. */
const SAME_OPACITY = 0.0005

/** The color a paint's picker shows: its color, at the opacity its row says. */
export function paintColor(paint: Paint, text = false): Color {
  return { ...paint.color, a: drawnOpacity(paint, text) }
}

/**
 * The paint once its picker reports `picked`. A color chosen on its own leaves the opacity as it
 * was; a chosen opacity becomes the paint's, and the color itself turns opaque, so that a text,
 * which draws both together, looks as opaque as the number says. A text's color turns opaque
 * whichever was chosen, for the same reason.
 */
export function withPaintColor<T extends Paint>(paint: T, picked: Color, text = false): T {
  const shown = drawnOpacity(paint, text)
  if (Math.abs(picked.a - shown) < SAME_OPACITY) {
    return { ...paint, color: { ...picked, a: text ? 1 : paint.color.a }, opacity: shown }
  }
  return { ...paint, color: { ...picked, a: 1 }, opacity: picked.a }
}

/**
 * The same for a paint kept as OkHCL, whose changes are written with an opacity of their own. It
 * goes to the color and the paint alike, so a text is given the one that draws right twice over.
 */
export function okhclAtOpacity(
  controls: OkHCLControls | null,
  opacity: number,
  text = false
): OkHCLControls | null {
  if (!controls) return null
  const written = (chosen: number) => (text ? Math.sqrt(chosen) : chosen)
  return {
    ...controls,
    okhcl: controls.okhcl && { ...controls.okhcl, a: opacity },
    updateOkHCL: (patch) => controls.updateOkHCL({ ...patch, a: written(patch.a ?? opacity) })
  }
}

/** The paint as one color, which a gradient gives from its first stop, even one that fades in. */
export function solidPaint(fill: Fill): Fill {
  const color = fill.gradientStops?.[0]?.color ?? fill.color
  return { ...fill, type: 'SOLID', color: { ...color, a: 1 } }
}
