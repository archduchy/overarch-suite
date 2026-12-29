import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  isGIF,
  isVideoClip,
  isVideoFile,
  MAX_ANIMATION_BYTES,
  MAX_VIDEO_BYTES
} from '@open-pencil/scene-graph/media'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'

/** What a video's first frame says about it: its size, and the frame itself as an image. */
export interface VideoPoster {
  width: number
  height: number
  /** The frame as an encoded image the canvas can draw. */
  image: Uint8Array
}

/**
 * Decodes a clip's first frame; rejects when it cannot be played. Core has no decoder of its own,
 * so the host passes one as the editor's `readVideoPoster`.
 */
export type VideoPosterReader = (clip: Uint8Array) => Promise<VideoPoster>

/** Why a video or GIF was not added: it is over the size limit, or cannot be played. */
export type MediaFileProblem = 'too-large' | 'unreadable'

export class MediaFileError extends Error {
  constructor(
    readonly fileName: string,
    readonly problem: MediaFileProblem,
    /** The most bytes such a file may take. */
    readonly maxBytes: number,
    options?: ErrorOptions
  ) {
    super(
      problem === 'too-large'
        ? `${fileName} is over ${maxBytes / 1024 / 1024} MB`
        : `${fileName} cannot be played`,
      options
    )
    this.name = 'MediaFileError'
  }
}

/** Fails for a video or GIF too large to add, by its size alone, so none of it is read. */
export function checkMediaFileSize(file: Pick<File, 'name' | 'type' | 'size'>): void {
  let limit = Infinity
  if (isVideoFile(file)) limit = MAX_VIDEO_BYTES
  else if (file.type === 'image/gif') limit = MAX_ANIMATION_BYTES
  if (file.size > limit) throw new MediaFileError(file.name, 'too-large', limit)
}

/** A video file's clip with its first frame; a `MediaFileError` says why there is none. */
export async function readVideoFile(
  file: File,
  readPoster: VideoPosterReader | undefined
): Promise<{ clip: Uint8Array; poster: VideoPoster }> {
  checkMediaFileSize(file)
  const clip = new Uint8Array(await file.arrayBuffer())
  if (!readPoster || !isVideoClip(clip))
    throw new MediaFileError(file.name, 'unreadable', MAX_VIDEO_BYTES)
  try {
    return { clip, poster: await readPoster(clip) }
  } catch (error) {
    throw new MediaFileError(file.name, 'unreadable', MAX_VIDEO_BYTES, { cause: error })
  }
}

/**
 * The clips of the layers copied last. The clipboard's HTML carries a video's poster but not its
 * clip, which Figma does not read there, so a paste into another open document takes it from here.
 */
let copiedClips: ReadonlyMap<string, Uint8Array> = new Map()

export function rememberCopiedClips(images: ReadonlyMap<string, Uint8Array>): void {
  copiedClips = new Map([...images].filter(([, bytes]) => isVideoClip(bytes) || isGIF(bytes)))
}

/** Gives `graph` the clips `nodes` play and it lacks, when they are among those copied last. */
export function restoreCopiedClips(graph: SceneGraph, nodes: Iterable<SceneNode>): void {
  if (copiedClips.size === 0) return
  for (const node of nodes) {
    for (const hash of layerMediaHashes(node)) {
      const clip = copiedClips.get(hash)
      if (clip && !graph.images.has(hash)) graph.images.set(hash, clip)
    }
  }
}
