import { computeImageHash, isLazyImageName, mapTexts } from '@open-pencil/scene-graph/images'

/** The same plain data with `from` replaced by `to` in every text, sharing what did not change. */
export const renamed = <T>(value: T, from: string, to: string): T =>
  mapTexts(value, (text) => text.replaceAll(from, to))

/**
 * Names painted pictures in `images` by their bytes, as another document or a shared board takes
 * no other name, and in `layers`, plain data that shows them.
 */
export function namedByBytes<T>(images: Map<string, Uint8Array>, layers: T): T {
  let named = layers
  for (const [name, bytes] of images) {
    if (!isLazyImageName(name)) continue
    const hash = computeImageHash(bytes)
    images.delete(name)
    images.set(hash, bytes)
    named = renamed(named, name, hash)
  }
  return named
}
