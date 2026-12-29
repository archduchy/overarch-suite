import { computeImageHash, imageHeader } from '@open-pencil/scene-graph/images'
import { gifFrameSize, isVideoClip } from '@open-pencil/scene-graph/media'

const MAX_IMAGE_BYTES = 100 * 1024 * 1024
/** Past any camera's picture; showing one takes four bytes a pixel, however small its file. */
const MAX_IMAGE_SIDE = 16_384
/**
 * Phones take photos of 200 megapixels, always as JPEGs, which are decoded at the size they are
 * shown. Everything else is decoded whole first.
 */
const MAX_JPEG_PIXELS = 200_000_000
const MAX_IMAGE_PIXELS = 100_000_000

const TOO_LARGE = 'It holds a picture that is too large'

/** What keeps a board from taking a picture under a name, or null when it may. */
export function findImageFault(name: string, bytes: Uint8Array): string | null {
  if (bytes.byteLength > MAX_IMAGE_BYTES) return TOO_LARGE
  const fault = isVideoClip(bytes) ? null : findSizeFault(bytes)
  if (fault) return fault
  return computeImageHash(bytes) === name ? null : 'It holds a picture under a wrong name'
}

/** What a picture decodes to is bounded by its size, so one that hides it is not taken. */
function findSizeFault(bytes: Uint8Array): string | null {
  const header = imageHeader(bytes)
  if (!header) return 'It holds a picture that cannot be read'
  // A GIF whose first frame is larger than it says it is decodes at the size of that frame.
  const frame = header.type === 'image/gif' ? gifFrameSize(bytes) : null
  const width = Math.max(header.width, frame?.width ?? 0)
  const height = Math.max(header.height, frame?.height ?? 0)
  const pixels = header.type === 'image/jpeg' ? MAX_JPEG_PIXELS : MAX_IMAGE_PIXELS
  return Math.max(width, height) > MAX_IMAGE_SIDE || width * height > pixels ? TOO_LARGE : null
}
