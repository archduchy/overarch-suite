export { readFigFile, parseFigFile, type ParseFigFileOptions } from './read'
export { madeDuplicateResourcesLocal } from './duplicate-resources'
export {
  exportFigFile,
  exportFigFileStream,
  setFigCanvasCompressor,
  type FigCanvasCompressor,
  type FigCanvasParts,
  type FigFileExtrasOptions
} from './write'
export { FIG_PICTURES_WITHOUT_ROOM } from './export/images'
export { cleanCopyReport, type CleanCopyReport } from './export/clean-copy'
export { figFileValues, type FigFileValues } from './export/storable'
export {
  documentThumbnailSubject,
  figThumbnailPageId,
  type ThumbnailSubject
} from './thumbnail-page'
export {
  isReaderPagePending as isFigPagePending,
  pendingReaderPageOfNode as pendingFigPageOfNode,
  populateFigPage,
  populateAllFigPages,
  readerDiagnostics
} from '#core/kiwi/fig/session/document-state'
export { hasOpenedFigArchive, openedFigArchive } from '#core/kiwi/fig/session/original-archive'
export { buildFontDigestMap } from '#core/kiwi/fig/node-change/font/digests'
export { stopFigReaderWorker } from '#core/kiwi/fig/population/client'
