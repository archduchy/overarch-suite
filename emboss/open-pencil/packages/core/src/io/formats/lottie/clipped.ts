import type { LottieLayer, LottiePrecompLayer } from './model'

/** The kind of `LottieEffect` a drop shadow is, which nothing is clipped to. */
const DROP_SHADOW = 25

/**
 * A layer with those clipped to it, top first: a copy of it as the alpha matte of the clipped ones,
 * which lie on it. Its opacity counts for all of them, so a layer that lets some through is
 * composed with them and the composition takes its opacity. `compose` makes a composition of
 * layers, as large as the one they are in.
 */
export function clippedLayers(
  layer: LottieLayer,
  clipped: LottieLayer[],
  compose: (layers: LottieLayer[]) => LottiePrecompLayer
): LottieLayer[] {
  if (clipped.length === 0) return [layer]
  const over = clipped.length === 1 ? clipped[0] : compose(clipped)
  const { o } = layer.ks
  const base: LottieLayer = { ...layer, ks: { ...layer.ks, o: { a: 0, k: 100 } } }
  const matte: LottieLayer = {
    ...base,
    td: 1,
    ef: base.ef?.filter(({ ty }) => ty !== DROP_SHADOW)
  }
  const layers: LottieLayer[] = [matte, { ...over, tt: 1 }, base]
  if (o.a === 0 && o.k === 100) return layers
  const whole = compose(layers)
  return [{ ...whole, ks: { ...whole.ks, o } }]
}
