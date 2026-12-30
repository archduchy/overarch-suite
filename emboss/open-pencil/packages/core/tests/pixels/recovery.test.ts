import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { delay } from 'es-toolkit'

import { encodePNG } from '@open-pencil/pixels'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import { exportFigFile } from '#core/io/formats/fig/export'
import { parseFigFile } from '#core/io/formats/fig/read'

import {
  closeEditors,
  drawStroke,
  imageFill,
  openEditor,
  patternPixels,
  pictureDocument,
  RED,
  rgbaOf,
  shownHash
} from './helpers'
import { diskJournals } from './journal-root'

afterAll(closeEditors)

let folder = ''
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'painting-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const journals = () => diskJournals(join(folder, 'journals'))
const journalFile = () => {
  const names = readdirSync(join(folder, 'journals', 'document'))
  return join(folder, 'journals', 'document', expectDefined(names.at(0), 'journal'))
}
const keep = (editor: Editor) =>
  editor.pictures.keepJournal({ id: () => 'document', root: journals() })

function line(editor: Editor, y: number): void {
  drawStroke(editor, [
    [20, y],
    [280, y]
  ])
}

const copyOf = async (editor: Editor) => new Uint8Array(await exportFigFile(editor.graph))

/** The document as it opens after a crash, from its last copy. */
async function reopened(copy: Uint8Array) {
  const graph = await parseFigFile(copy)
  const editor = openEditor({ graph })
  keep(editor)
  return { editor, found: await editor.pictures.recover() }
}

const layerNamed = (graph: SceneGraph, name: string) =>
  [...graph.getAllNodes()].find((node) => node.name === name)

async function pixelsOf(editor: Editor, name = 'Photo'): Promise<Uint8Array> {
  const node = expectDefined(layerNamed(editor.graph, name), 'layer')
  const session = await editor.pictures.open(node.id)
  return rgbaOf(session.grid)
}

/** A painted document whose copy is from before any painting. */
async function painted(strokes = 2) {
  const made = pictureDocument()
  keep(made.editor)
  const copy = await copyOf(made.editor)
  const session = await made.editor.pictures.open(made.node.id)
  for (let i = 1; i <= strokes; i++) line(made.editor, 50 * i)
  await made.editor.pictures.settled()
  return { ...made, copy, session }
}

describe('painting after a crash', () => {
  test('a program killed in the middle of a stroke loses only that stroke', async () => {
    const child = Bun.spawn(
      [process.execPath, join(import.meta.dir, 'killed-while-painting.ts'), folder],
      { stdout: 'pipe', stderr: 'inherit' }
    )
    const decoder = new TextDecoder()
    let said = ''
    for await (const chunk of child.stdout) {
      said += decoder.decode(chunk, { stream: true })
      if (!said.includes('drawing')) continue
      await Bun.sleep(100)
      child.kill('SIGKILL')
      break
    }
    await child.exited
    const strokes = [...said.matchAll(/^stroke (\w+)/gm)].map(([, hash]) => hash)
    expect(strokes).toHaveLength(3)

    const { editor, found } = await reopened(new Uint8Array(readFileSync(join(folder, 'copy.fig'))))
    expect(found).toBe(1)
    expect(computeImageHash(await pixelsOf(editor))).toBe(strokes[2])
  }, 30_000)

  test('what came back can be undone, saved, and lost again', async () => {
    const { copy, session, hash } = await painted()
    const first = await reopened(copy)
    expect(first.found).toBe(1)
    const node = expectDefined(layerNamed(first.editor.graph, 'Photo'), 'layer')
    expect(await pixelsOf(first.editor)).toEqual(rgbaOf(session.grid))
    first.editor.undoAction()
    expect(shownHash(first.editor, node.id)).toBe(hash)
    first.editor.redoAction()
    await first.editor.pictures.open(node.id)
    line(first.editor, 200)
    await first.editor.pictures.settled()
    const later = rgbaOf(expectDefined(first.editor.pictures.session, 'session').grid)

    // A second crash before a new copy was made: the old copy, and the journal of both.
    const second = await reopened(copy)
    expect(second.found).toBe(1)
    expect(await pixelsOf(second.editor)).toEqual(later)
  })

  test('undone strokes stay undone', async () => {
    const { editor, copy, session } = await painted()
    editor.undoAction()
    await editor.pictures.settled()
    const after = await reopened(copy)
    expect(after.found).toBe(1)
    expect(await pixelsOf(after.editor)).toEqual(rgbaOf(session.grid))
  })

  test('a copy made after the last stroke is left as it is', async () => {
    const { editor, session } = await painted()
    const after = await reopened(await copyOf(editor))
    expect(after.found).toBe(0)
    expect(await pixelsOf(after.editor)).toEqual(rgbaOf(session.grid))
  })

  test('a copy from between two strokes gets the later one', async () => {
    const { editor, session } = await painted(1)
    const between = await copyOf(editor)
    line(editor, 200)
    await editor.pictures.settled()
    const after = await reopened(between)
    expect(after.found).toBe(1)
    expect(await pixelsOf(after.editor)).toEqual(rgbaOf(session.grid))
  })

  test('a layer the copy does not have comes back where it was', async () => {
    const { editor, pageId, hash } = pictureDocument()
    keep(editor)
    const copy = await copyOf(editor)
    const node = editor.graph.createNode('RECTANGLE', pageId, {
      name: 'Later',
      x: 700,
      y: 90,
      width: 150,
      height: 140,
      fills: [{ ...expectDefined(layerNamed(editor.graph, 'Photo')?.fills[0], 'fill') }]
    })
    expect(shownHash(editor, node.id)).toBe(hash)
    // Painted over whole, so its picture is not the other layer's any more.
    const session = await editor.pictures.open(node.id)
    line(editor, 100)
    await editor.pictures.settled()
    const pixels = rgbaOf(session.grid)
    const photo = expectDefined(layerNamed(editor.graph, 'Photo'), 'photo')
    editor.graph.deleteNode(photo.id)

    const graph = await parseFigFile(copy)
    graph.deleteNode(expectDefined(layerNamed(graph, 'Photo'), 'photo').id)
    const after = openEditor({ graph })
    keep(after)
    expect(await after.pictures.recover()).toBe(1)
    const made = expectDefined(layerNamed(after.graph, 'Recovered picture'), 'recovered layer')
    expect([made.x, made.y, made.width, made.height]).toEqual([700, 90, 150, 140])
    expect(await pixelsOf(after, 'Recovered picture')).toEqual(pixels)
  })

  test('a journal cut off in its last record gives the stroke before it', async () => {
    const { editor, copy, session } = await painted(1)
    const before = rgbaOf(session.grid)
    line(editor, 200)
    await editor.pictures.settled()
    const file = journalFile()
    truncateSync(file, readFileSync(file).length - 5)
    const after = await reopened(copy)
    expect(after.found).toBe(1)
    expect(await pixelsOf(after.editor)).toEqual(before)
  })

  test('a journal damaged in the middle never gives wrong pixels', async () => {
    const { copy, session, original } = await painted(1)
    const [none, one] = [rgbaOf(original), rgbaOf(session.grid)]
    const file = journalFile()
    const bytes = readFileSync(file)
    for (const at of [0.1, 0.4, 0.7, 0.95]) {
      const damaged = Uint8Array.from(bytes)
      damaged[Math.floor(damaged.length * at)] ^= 0xff
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, damaged)
      const { editor } = await reopened(copy)
      const pixels = await pixelsOf(editor)
      expect(Buffer.compare(pixels, none) === 0 || Buffer.compare(pixels, one) === 0).toBe(true)
      await editor.pictures.dispose()
    }
  })

  test('a file that is no journal at all does not stop the document from opening', async () => {
    const { copy, original } = await painted(1)
    writeFileSync(journalFile(), 'not a journal')
    const { editor, found } = await reopened(copy)
    expect(found).toBe(0)
    expect(await pixelsOf(editor)).toEqual(rgbaOf(original))
  })
})

describe('painting after a crash that comes after a save', () => {
  /** Saves as the app does: the file and a new copy, then the note in the journal. */
  async function save(editor: Editor): Promise<Uint8Array> {
    const copy = await copyOf(editor)
    await editor.pictures.saved()
    return copy
  }

  test('strokes since the save come back, also after a second save', async () => {
    const { editor, session } = await painted(1)
    const first = await save(editor)
    line(editor, 150)
    await editor.pictures.settled()
    const second = rgbaOf(session.grid)
    const after = await reopened(first)
    expect(after.found).toBe(1)
    expect(await pixelsOf(after.editor)).toEqual(second)
    await after.editor.pictures.dispose()

    const later = await save(editor)
    line(editor, 200)
    line(editor, 230)
    await editor.pictures.settled()
    const last = await reopened(later)
    expect(last.found).toBe(1)
    expect(await pixelsOf(last.editor)).toEqual(rgbaOf(session.grid))
  })

  test('they come back when the picture was opened again after the save', async () => {
    const { editor, node, session } = await painted(1)
    await session.close()
    const copy = await save(editor)
    const again = await editor.pictures.open(node.id)
    line(editor, 200)
    await editor.pictures.settled()
    const after = await reopened(copy)
    expect(after.found).toBe(1)
    expect(await pixelsOf(after.editor)).toEqual(rgbaOf(again.grid))
  })

  test('they come back on a copy from before the save, when none was made after it', async () => {
    const { editor, copy, session } = await painted(1)
    await editor.pictures.saved()
    line(editor, 200)
    await editor.pictures.settled()
    const after = await reopened(copy)
    expect(after.found).toBe(1)
    expect(await pixelsOf(after.editor)).toEqual(rgbaOf(session.grid))
  })

  test('a stroke undone after the save stays undone, and redo is not brought back', async () => {
    const { editor, session } = await painted(2)
    const copy = await save(editor)
    editor.undoAction()
    await editor.pictures.settled()
    const after = await reopened(copy)
    expect(after.found).toBe(1)
    expect(await pixelsOf(after.editor)).toEqual(rgbaOf(session.grid))
  })

  test.each(['a stroke', 'an undo'])(
    '%s after the save comes back when tidying left out every note before it',
    async (next: string) => {
      const { editor, node, session } = await painted(2)
      const other = editor.graph.createNode('RECTANGLE', editor.graph.getPages()[0].id, {
        name: 'Other',
        x: 400,
        width: 300,
        height: 280,
        fills: [imageFill(editor.storeImage(new Uint8Array(encodePNG(patternPixels(300, 280)))))]
      })
      await editor.pictures.open(other.id)
      // Strokes that were undone and replaced, so tidying has much to leave out.
      for (let i = 0; i < 4; i++) {
        line(editor, 100)
        editor.undoAction()
      }
      await editor.pictures.settled()
      const copy = await save(editor)
      const file = journalFile()
      editor.pictures.setLimits({ journal: statSync(file).size })
      line(editor, 150)
      for (let i = 0; i < 200 && journalFile() === file; i++) {
        // oxlint-disable-next-line no-await-in-loop -- waits for the file to be written anew
        await delay(5)
      }
      expect(journalFile()).not.toBe(file)

      const saved = rgbaOf(session.grid)
      if (next === 'an undo') {
        editor.undoAction()
        editor.undoAction()
      } else {
        await editor.pictures.open(node.id)
        line(editor, 200)
      }
      await editor.pictures.settled()
      const last = await pixelsOf(editor)
      expect(last).not.toEqual(saved)
      const after = await reopened(copy)
      expect(await pixelsOf(after.editor)).toEqual(last)
    }
  )

  test('what came back can be undone and painted on, and survives the next crash', async () => {
    const { editor } = await painted(1)
    const copy = await save(editor)
    const atSave = await pixelsOf(editor)
    line(editor, 200)
    await editor.pictures.settled()
    const { editor: second, found } = await reopened(copy)
    expect(found).toBe(1)
    const node = expectDefined(layerNamed(second.graph, 'Photo'), 'layer')
    second.undoAction()
    expect(await pixelsOf(second)).toEqual(atSave)
    second.redoAction()
    await second.pictures.open(node.id)
    line(second, 230)
    await second.pictures.settled()
    const third = await reopened(copy)
    expect(third.found).toBe(1)
    expect(await pixelsOf(third.editor)).toEqual(await pixelsOf(second))
  })

  test('two pictures of one document each get their own strokes back', async () => {
    const { editor, node, pageId } = await painted(1)
    const other = editor.graph.createNode('RECTANGLE', pageId, {
      name: 'Other',
      x: 400,
      width: 300,
      height: 280,
      fills: [{ ...node.fills[0] }]
    })
    await editor.pictures.open(other.id)
    line(editor, 100)
    const copy = await save(editor)
    line(editor, 180)
    await editor.pictures.open(node.id)
    line(editor, 240)
    await editor.pictures.settled()
    const after = await reopened(copy)
    expect(after.found).toBe(2)
    expect(await pixelsOf(after.editor, 'Other')).toEqual(await pixelsOf(editor, 'Other'))
    expect(await pixelsOf(after.editor)).toEqual(await pixelsOf(editor))
  })
})

describe('pictures made here, after a crash', () => {
  const blank = (editor: Editor, name: string, x: number) =>
    editor.pictures.addEmpty({ width: 300, height: 280, center: { x, y: 140 }, name })

  test('strokes on new empty pictures come back, each on its own', async () => {
    const { editor } = pictureDocument()
    keep(editor)
    const ids = [await blank(editor, 'First', 800), await blank(editor, 'Second', 1200)]
    await editor.pictures.open(ids[1])
    const copy = await copyOf(editor)
    line(editor, 180)
    await editor.pictures.open(ids[0])
    line(editor, 60)
    await editor.pictures.settled()
    const after = await reopened(copy)
    expect(after.found).toBe(2)
    expect(layerNamed(after.editor.graph, 'Recovered picture')).toBeUndefined()
    for (const name of ['First', 'Second']) {
      // oxlint-disable-next-line no-await-in-loop -- one picture is open at a time
      expect(await pixelsOf(after.editor, name)).toEqual(await pixelsOf(editor, name))
    }
  })

  test('strokes on pixels copied to a new layer come back', async () => {
    const { editor } = await painted(1)
    const id = await editor.pictures.copyToNewLayer()
    const session = await editor.pictures.open(id)
    const copy = await copyOf(editor)
    line(editor, 200)
    await editor.pictures.settled()
    const after = await reopened(copy)
    expect(after.found).toBe(1)
    expect(await pixelsOf(after.editor, 'Photo copy')).toEqual(rgbaOf(session.grid))
  })

  test('strokes on layers turned into a picture come back', async () => {
    const { editor, node } = pictureDocument()
    keep(editor)
    const id = await editor.pictures.turnInto([node.id], { name: 'Flat' })
    const session = await editor.pictures.open(id)
    const copy = await copyOf(editor)
    line(editor, 200)
    await editor.pictures.settled()
    const after = await reopened(copy)
    expect(after.found).toBe(1)
    expect(await pixelsOf(after.editor, 'Flat')).toEqual(rgbaOf(session.grid))
  })
})

describe('the journal of painting', () => {
  test('goes when the document closes saved or is discarded, and stays otherwise', async () => {
    const kept = () => existsSync(join(folder, 'journals', 'document'))
    const saved = await painted()
    expect(saved.editor.pictures.hasUnsaved).toBe(true)
    await saved.editor.pictures.saved()
    expect(saved.editor.pictures.hasUnsaved).toBe(false)
    await saved.editor.pictures.dispose()
    expect(kept()).toBe(false)

    const unsaved = await painted()
    await unsaved.editor.pictures.dispose()
    expect(kept()).toBe(true)

    const discarded = await reopened(unsaved.copy)
    await discarded.editor.pictures.discard()
    expect(kept()).toBe(false)
    await discarded.editor.pictures.dispose()
    expect(kept()).toBe(false)
  })

  test('brings back nothing from before the last save', async () => {
    const { editor, copy } = await painted()
    await editor.pictures.saved()
    expect((await reopened(copy)).found).toBe(0)
  })

  test('takes a stroke in progress only once it ends', async () => {
    const { editor, copy, session, original } = await painted(0)
    const stroke = session.beginStroke(RED)
    stroke.add([{ x: 50, y: 50, pressure: 1 }])
    await editor.pictures.settled()
    const after = await reopened(copy)
    expect(after.found).toBe(0)
    expect(await pixelsOf(after.editor)).toEqual(rgbaOf(original))
    stroke.cancel()
  })

  test('finds the place of an old copy though its pixels left the file long ago', async () => {
    const { editor, node, session } = await painted()
    const copy = await copyOf(editor)
    const shown = shownHash(editor, node.id)
    // Small enough that the oldest steps go again and again, and the file is written anew.
    editor.pictures.setLimits({ journal: statSync(journalFile()).size })
    const files = new Set<string>()
    for (let i = 0; i < 24; i++) {
      line(editor, 10 + i * 11)
      // oxlint-disable-next-line no-await-in-loop -- each stroke is kept before the next, as by hand
      for (let j = 0; j < 8; j++) await editor.pictures.settled().then(() => delay(0))
      files.add(journalFile())
    }
    expect(files.size).toBeGreaterThan(3)
    expect(editor.graph.images.has(shown)).toBe(false)
    const after = await reopened(copy)
    expect(after.found).toBe(1)
    expect(await pixelsOf(after.editor)).toEqual(rgbaOf(session.grid))
  })
})
