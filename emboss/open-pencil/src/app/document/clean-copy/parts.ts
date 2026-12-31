import { compact } from 'es-toolkit'

import type { cleanCopyReport } from '@open-pencil/core/io/formats/fig'
import type { messageStores } from '@open-pencil/vue/i18n'

import { wholePicturesMessage } from './whole'

type Messages = ReturnType<typeof messageStores.files.get>

/** What the question before a clean copy says: what the copy goes without, and what stays in it. */
export function cleanCopyParts(report: ReturnType<typeof cleanCopyReport>, t: Messages) {
  const goes = compact([
    report.masks > 0 && t.cleanCopyMasks(report.masks),
    report.earlier > 0 && t.cleanCopyEarlier(report.earlier),
    report.parts > 0 && t.cleanCopyParts(report.parts),
    report.hidden > 0 && t.cleanCopyHidden(report.hidden),
    report.unused > 0 && t.cleanCopyUnused(report.unused),
    report.library && t.cleanCopyLibrary
  ])
  const stays = compact([
    report.whole.length > 0 && wholePicturesMessage(report.whole),
    t.cleanCopyCropped,
    t.cleanCopyComments,
    t.cleanCopyDetails
  ])
  return [
    { id: 'goes', title: t.cleanCopyGoes, lines: goes.length > 0 ? goes : [t.cleanCopyNothing] },
    { id: 'stays', title: t.cleanCopyStays, lines: stays }
  ]
}
