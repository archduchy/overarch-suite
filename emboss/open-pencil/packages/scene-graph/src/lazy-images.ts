/**
 * An image store some of whose bytes are made only when asked for, as a painted picture's PNG is.
 * It reads like the plain map every document starts with, so whatever reads `graph.images` finds
 * the right bytes; the functions below let copies, checks, and saves of a document do without
 * bytes nobody needs yet.
 */
export interface LazyImages extends Map<string, Uint8Array> {
  /** The images held as bytes, without those made on demand. */
  readonly stored: Map<string, Uint8Array>
  /** Whether `name` is or was an image this document made on demand. */
  isLazy(name: string): boolean
  /** A copy that keeps what each image shows now, whatever becomes of the document. */
  share(): Map<string, Uint8Array>
  /**
   * Resolves once the bytes of every image a layer shows exist, so reading them takes no time.
   * Rejects with `UnreadableImageError` when those of one cannot be made any more.
   */
  prepare(): Promise<void>
}

const UNREADABLE = {
  save: 'nothing was saved. Undo or redo to another step, or delete the layer, then save again.',
  publish:
    'nothing was published. Wait a moment and publish again. If that doesn’t help, undo or redo to another step, or delete the layer.'
}

/** A file or a library would show a layer without its picture, so none is written. */
export class UnreadableImageError extends Error {
  constructor(layerName?: string, task: keyof typeof UNREADABLE = 'save') {
    const which = layerName ? `The picture on “${layerName}”` : 'A picture in this document'
    super(`${which} could not be read, so ${UNREADABLE[task]}`)
    this.name = 'UnreadableImageError'
  }
}

/** What the name of an image made on demand begins with; no file keeps such a name. */
export const LAZY_IMAGE_PREFIX = 'px-'

export const isLazyImageName = (name: string): boolean => name.startsWith(LAZY_IMAGE_PREFIX)

type Images = Map<string, Uint8Array>

const isLazyImages = (images: ReadonlyMap<string, Uint8Array>): images is LazyImages =>
  'stored' in images

/** The images `images` holds as bytes: all of them, unless some are made on demand. */
export function storedImages(images: Images): Images {
  return isLazyImages(images) ? images.stored : images
}

/** A copy of an image store, as `new Map(images)` makes, that makes no bytes for it. */
export function copyImageStore(images: Images): Images {
  return isLazyImages(images) ? images.share() : new Map(images)
}

/** Whether `name` is an image this document made on demand, which files name by its bytes. */
export function isLazyImage(images: ReadonlyMap<string, Uint8Array>, name: string): boolean {
  return isLazyImages(images) && images.isLazy(name)
}

/** Waits for the bytes of the images made on demand, before a save or an export reads them. */
export async function prepareImages(images: Images): Promise<void> {
  if (isLazyImages(images)) await images.prepare()
}

/**
 * The same plain data with every text in it as `map` gives it, sharing what did not change. Byte
 * arrays are left as they are.
 */
export function mapTexts<T>(value: T, map: (text: string) => string): T
export function mapTexts(value: unknown, map: (text: string) => string): unknown {
  if (typeof value === 'string') return map(value)
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value
  if (value instanceof Map) {
    const items = [...value].map(([key, item]) => [key, item, mapTexts(item, map)] as const)
    return items.some(([, item, next]) => item !== next)
      ? new Map(items.map(([key, , next]) => [key, next]))
      : value
  }
  if (value instanceof Set) return new Set([...value].map((item) => mapTexts(item, map)))
  if (Array.isArray(value)) {
    const items = value.map((item: unknown) => mapTexts(item, map))
    return items.some((item, i) => item !== value[i]) ? items : value
  }
  const entries = Object.entries(value)
  const next = entries.map(([key, item]) => [key, mapTexts(item, map)] as const)
  return next.some(([, item], i) => item !== entries[i][1]) ? Object.fromEntries(next) : value
}
