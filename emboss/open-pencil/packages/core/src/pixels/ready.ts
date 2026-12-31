import { prepareImages } from '@open-pencil/scene-graph/images'

/**
 * Waits for the painted pictures an export is about to draw. One that cannot be had does not stop
 * it: an export shows what there is, and only a save must have every picture.
 */
export async function picturesReady(images: Map<string, Uint8Array>): Promise<void> {
  await prepareImages(images).catch((error: unknown) => {
    console.warn('[Export] A painted picture is missing:', error)
  })
}
