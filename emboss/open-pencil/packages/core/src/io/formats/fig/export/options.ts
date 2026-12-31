import type { OnFigLeftOut } from '@open-pencil/fig'

import type { CleanCopyReport } from './clean-copy'
import type { DrawClippedPicture } from './clipped'
import type { FigThumbnailOptions } from './thumbnail'

export interface FigFileExtrasOptions extends FigThumbnailOptions {
  /** The page the thumbnail shows; the cover page when absent. */
  pageId?: string
  /** The name `meta.json` records for the file. */
  documentName?: string
  /**
   * Leaves the document's comments out of the file, for a server that keeps them itself, as
   * Cloud does; the file is then never the opened archive as it was.
   */
  withoutComments?: boolean
  /**
   * Leaves out the glyphs of text that has none saved, which take long to work out, for a copy
   * only OpenPencil reads.
   */
  withoutGlyphs?: boolean
  /** Draws a picture as the layer below lets it through; null saves such layers whole. */
  drawClipped?: DrawClippedPicture | null
  /**
   * Writes a copy to hand on: only with the pictures that show, and nothing of what they were made
   * from. Called with what the copy goes without.
   */
  onCleaned?: (left: CleanCopyReport) => void
  /** Told of the document's values the file goes without, once it is written, if there are any. */
  onLeftOut?: OnFigLeftOut
}
