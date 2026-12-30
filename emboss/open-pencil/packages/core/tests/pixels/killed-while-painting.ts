/**
 * Paints in a document until it is killed: a process of its own for `recovery.test.ts`. It writes
 * the copy a crash is recovered from, then says on each line what the layer shows by then.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { delay } from 'es-toolkit'

import { computeImageHash } from '@open-pencil/scene-graph/images'
import { expectDefined } from '@open-pencil/test-support/assert'

import { exportFigFile } from '#core/io/formats/fig/export'

import { drawStroke, pictureDocument, RED, rgbaOf } from './helpers'
import { diskJournals } from './journal-root'

const folder = expectDefined(process.argv.at(2), 'folder')
const { editor, node } = pictureDocument()
editor.pictures.keepJournal({ id: () => 'document', root: diskJournals(join(folder, 'journals')) })
writeFileSync(join(folder, 'copy.fig'), new Uint8Array(await exportFigFile(editor.graph)))

const session = await editor.pictures.open(node.id)
for (let i = 1; i <= 3; i++) {
  drawStroke(editor, [
    [20, 60 * i],
    [280, 60 * i]
  ])
  await editor.pictures.settled()
  process.stdout.write(`stroke ${computeImageHash(rgbaOf(session.grid))}\n`)
}
const stroke = session.beginStroke(RED)
stroke.add([{ x: 10, y: 10, pressure: 1 }])
process.stdout.write('drawing\n')
// Goes on with the stroke that is never finished.
for (let i = 0; ; i++) {
  stroke.add([{ x: 10 + (i % 280), y: 10 + (i % 260), pressure: 1 }])
  await delay(1)
}
