import { afterEach, describe, expect, test } from 'bun:test'

import { effectScope } from 'vue'

import { decodePNG } from '@open-pencil/pixels'
import { expectDefined } from '@open-pencil/test-support/assert'

import { setActiveEditorStore } from '@/app/editor/active-store'
import { pickTool } from '@/app/editor/picture-mode/actions'
import { removeColor, removeFringe } from '@/app/editor/picture-mode/cleanup'
import { useMaskColors } from '@/app/editor/picture-mode/colors'
import { cutOut, startCutout } from '@/app/editor/picture-mode/cutout'
import { addLine } from '@/app/editor/picture-mode/lines'
import {
  addMask,
  endMask,
  invertMask,
  previewMask,
  setMask,
  showPart
} from '@/app/editor/picture-mode/mask'
import { leavePicture, openPicture } from '@/app/editor/picture-mode/open'
import { pressPictureKey } from '@/app/editor/picture-mode/press'
import { applyRefine, changeRefine, startRefine } from '@/app/editor/picture-mode/refine'
import { pictureSettings } from '@/app/editor/picture-mode/settings'
import { maskOf } from '@/app/editor/picture-mode/state'

import {
  BLUE,
  drag,
  labels,
  openHalves,
  settled,
  type OpenPicture
} from '#tests/helpers/picture-mode/session'
import { toasts } from '#tests/helpers/picture/document'
import { clearToasts } from '#tests/helpers/toasts'

afterEach(clearToasts)

/** The pixel the layer's own fill has at a place, as every window and export shows it. */
async function shown({ store, id }: OpenPicture, x: number, y: number): Promise<number[]> {
  await store.pictures.saved()
  const [fill] = expectDefined(store.graph.getNode(id), 'layer').fills
  const bytes = expectDefined(store.graph.images.get(fill.imageHash ?? ''), 'picture')
  return [...(await decodePNG(bytes)).colorAt(x, y)]
}

const box = (from: number, to: number) => [
  { x: from, y: from },
  { x: to, y: from },
  { x: to, y: to },
  { x: from, y: to }
]

describe('a mask', () => {
  test('and a picture in two tabs each keep their own colors', async () => {
    const onMask = await openHalves()
    const onPicture = await openHalves()
    const bars = effectScope()
    try {
      bars.run(useMaskColors)
      pictureSettings.front = [255, 0, 0]
      setActiveEditorStore(onMask.store)
      await addMask(onMask.store, onMask.mode, 'all')
      expect(pictureSettings.front).toEqual([0, 0, 0])
      setActiveEditorStore(onPicture.store)
      expect(pictureSettings.front).toEqual([255, 0, 0])
      setActiveEditorStore(onMask.store)
      expect(pictureSettings.front).toEqual([0, 0, 0])
      await leavePicture(onPicture.store)
      expect(pictureSettings.front).toEqual([0, 0, 0])
      await leavePicture(onMask.store)
      expect(pictureSettings.front).toEqual([255, 0, 0])
    } finally {
      bars.stop()
    }
  })

  test('is painted on right after it was added, and hides without taking pixels away', async () => {
    const open = await openHalves()
    const { store, mode } = open
    pictureSettings.front = [255, 0, 0]
    await addMask(store, mode, 'all')
    expect(mode.session?.part).toBe('mask')
    expect(pictureSettings.front).toEqual([0, 0, 0])
    Object.assign(pictureSettings.brush, { size: 10, hardness: 1 })
    drag(mode, 'brush', [[10, 10]])
    await settled(mode)
    expect((await shown(open, 10, 10))[3]).toBe(0)
    expect(await shown(open, 30, 10)).toEqual([...BLUE])
    await showPart(store, mode, 'source')
    expect(pictureSettings.front).toEqual([255, 0, 0])
    expect(mode.session?.colorAt(10, 10)).toEqual(BLUE)
  })

  test('goes away with undo, and painting goes on on the picture', async () => {
    const { store, mode } = await openHalves()
    await addMask(store, mode, 'nothing')
    expect(maskOf(mode)?.on).toBe(true)
    store.undoAction()
    for (let turn = 0; turn < 200 && mode.session?.part !== 'source'; turn++) await Bun.sleep(1)
    expect(mode.session?.part).toBe('source')
    expect(maskOf(mode)).toBeNull()
  })

  test('its settings are one step each, and a preview is none', async () => {
    const open = await openHalves()
    const { store, mode } = open
    await addMask(store, mode, 'nothing')
    const before = labels(store).length
    previewMask(mode, { density: 0.25 })
    previewMask(mode, { density: 0.5 })
    expect(labels(store)).toHaveLength(before)
    await setMask(mode, { density: 0.5 })
    expect(labels(store)).toHaveLength(before + 1)
    expect((await shown(open, 10, 10))[3]).toBeCloseTo(128, -1)
    await setMask(mode, { on: false })
    expect(await shown(open, 10, 10)).toEqual([...BLUE])
  })

  test('inverts, applies and comes off', async () => {
    const open = await openHalves()
    const { store, mode, session } = open
    drag(mode, 'rectangle', [
      [0, 0],
      [20, 20]
    ])
    await addMask(store, mode, 'selection')
    expect((await shown(open, 40, 10))[3]).toBe(0)
    await invertMask(mode)
    expect((await shown(open, 10, 10))[3]).toBe(0)
    expect((await shown(open, 40, 10))[3]).toBe(255)
    await endMask(store, mode, 'apply')
    expect(mode.session?.part).toBe('source')
    expect(maskOf(mode)).toBeNull()
    expect(mode.session?.colorAt(10, 10)[3]).toBe(0)
    expect(session.closed).toBe(true)
    store.undoAction()
    expect(maskOf(mode)).not.toBeNull()
    await endMask(store, mode, 'remove')
    expect(await shown(open, 10, 10)).toEqual([...BLUE])
  })
})

describe('an edge made better', () => {
  test('is a step once it is applied, for a selection and for a mask', async () => {
    const { store, mode, session } = await openHalves()
    drag(mode, 'rectangle', [
      [10, 10],
      [30, 30]
    ])
    const steps = labels(store).length
    startRefine(mode, 'selection')
    changeRefine(mode, { shift: 4 })
    expect(labels(store)).toHaveLength(steps)
    expect(session.selection?.at(7, 20)).toBe(0)
    await applyRefine(mode)
    expect(session.selection?.at(7, 20)).toBe(255)
    expect(labels(store)).toHaveLength(steps + 1)
    await addMask(store, mode, 'selection')
    startRefine(mode, 'mask')
    changeRefine(mode, { shift: -4 })
    await applyRefine(mode)
    expect(mode.session?.recipes.mask?.at(7, 20)).toBe(0)
    expect(mode.session?.recipes.mask?.at(20, 20)).toBe(255)
  })

  test('Escape keeps the old edge and the picture open', async () => {
    const { store, mode, session } = await openHalves()
    drag(mode, 'rectangle', [
      [10, 10],
      [30, 30]
    ])
    const steps = labels(store).length
    startRefine(mode, 'selection')
    changeRefine(mode, { feather: 8 })
    pressPictureKey(store, mode, 'leave')
    expect(mode.refine).toBeNull()
    expect(mode.session).toBe(session)
    expect(labels(store)).toHaveLength(steps)
  })
})

describe('cutting out with two lines', () => {
  async function drawn(open: OpenPicture) {
    const { store, mode } = open
    await startCutout(store, mode)
    if (!mode.lines) throw new Error('No lines are being drawn')
    mode.lines = addLine(addLine(mode.lines, box(20, 24)), box(12, 36))
  }

  test('gives the layer a new mask, and keeps the lines for the next time', async () => {
    const open = await openHalves()
    const { store, mode } = open
    await drawn(open)
    await cutOut(mode)
    expect(toasts()).toEqual([])
    expect(mode.lines).toBeNull()
    expect(maskOf(mode)).not.toBeNull()
    expect((await shown(open, 22, 22))[3]).toBe(255)
    expect((await shown(open, 4, 4))[3]).toBe(0)
    expect(mode.session?.colorAt(4, 4)).toEqual(BLUE)
    await startCutout(store, mode)
    expect(mode.lines).toMatchObject({ lines: { inner: [box(20, 24)], outer: [box(12, 36)] } })
  })

  test('says what is missing, and asks before it replaces a mask', async () => {
    const open = await openHalves()
    const { store, mode } = open
    await startCutout(store, mode)
    await cutOut(mode)
    expect(toasts()).toEqual(['Draw the line inside first.'])
    expect(mode.lines).not.toBeNull()
    pressPictureKey(store, mode, 'leave')
    await addMask(store, mode, 'all')
    const before = maskOf(mode)
    await drawn(open)
    await cutOut(mode)
    expect(mode.question?.about).toBe('replace-mask')
    expect(maskOf(mode)).toEqual(before)
    await mode.question?.yes()
    for (let turn = 0; turn < 500 && mode.lines; turn++) await Bun.sleep(1)
    expect((await shown(open, 4, 4))[3]).toBe(0)
  })

  test('Escape gives up an open line first, then the lines, and never the picture', async () => {
    const { store, mode, session } = await openHalves()
    await startCutout(store, mode)
    drag(mode, 'brush', [[10, 10]])
    expect(mode.lines?.open).toHaveLength(1)
    pressPictureKey(store, mode, 'leave')
    expect(mode.lines?.open).toHaveLength(0)
    pressPictureKey(store, mode, 'leave')
    expect(mode.lines).toBeNull()
    expect(mode.session).toBe(session)
  })

  const ways: [string, (open: OpenPicture) => unknown][] = [
    ['another tool', ({ mode }) => pickTool(mode, 'brush')],
    ['leaving the picture', ({ store }) => leavePicture(store)],
    ['painting on the mask', ({ store, mode }) => addMask(store, mode, 'all')]
  ]
  test.each(ways)('%s puts the lines away, with the one not closed yet', async (_, go) => {
    const open = await openHalves()
    const { store, mode, id } = open
    await drawn(open)
    drag(mode, 'brush', [[50, 50]])
    const { side, lines, open: corners } = expectDefined(mode.lines, 'lines')
    expect(corners).toHaveLength(1)
    await go(open)
    expect(mode.lines).toBeNull()
    await openPicture(store, id)
    await startCutout(store, mode)
    expect(mode.lines).toMatchObject({ side, lines, open: corners })
  })

  test('looking at the lines of another layer keeps those put away', async () => {
    const open = await openHalves()
    const { store, mode, id } = open
    await drawn(open)
    const other = store.graph.createNode('RECTANGLE', store.graph.getPages()[0].id, {
      width: 64,
      height: 64,
      fills: expectDefined(store.graph.getNode(id), 'layer').fills
    })
    await openPicture(store, other.id)
    await startCutout(store, mode)
    expect(mode.lines?.lines).toEqual({ inner: [], outer: [] })
    await openPicture(store, id)
    await startCutout(store, mode)
    expect(mode.lines?.lines.inner).toEqual([box(20, 24)])
  })
})

describe('cleaning an edge', () => {
  test('takes a color out and leaves the rest', async () => {
    const { mode, session } = await openHalves()
    pictureSettings.front = [0, 0, 255]
    await removeColor(mode, 'main-color')
    expect(session.colorAt(10, 10)[3]).toBe(0)
    expect(session.colorAt(40, 10)).toEqual([0, 255, 0, 255])
  })

  test('the fringe goes as one step, and not while the mask is open', async () => {
    const { store, mode } = await openHalves()
    await removeFringe(mode, 3)
    expect(toasts()).toEqual([])
    const steps = labels(store).length
    await addMask(store, mode, 'all')
    await removeFringe(mode, 3)
    expect(labels(store)).toHaveLength(steps + 1)
  })
})

describe('a picture whose making is not all known', () => {
  test('is asked about first, and opens flattened', async () => {
    const open = await openHalves()
    const { store, mode, id } = open
    await addMask(store, mode, 'nothing')
    await store.pictures.saved()
    const node = expectDefined(store.graph.getNode(id), 'layer')
    pressPictureKey(store, mode, 'leave')
    for (let turn = 0; turn < 500 && mode.session; turn++) await Bun.sleep(1)
    // As a version to come would write it.
    const pluginData = node.pluginData.map((entry) =>
      entry.key === 'picture'
        ? { ...entry, value: JSON.stringify({ ...JSON.parse(entry.value), version: 99 }) }
        : entry
    )
    store.graph.updateNode(id, { pluginData })
    expect(await openPicture(store, id)).toBe(false)
    expect(mode.question?.about).toBe('flatten')
    await mode.question?.yes()
    expect(mode.session?.nodeId).toBe(id)
    expect(maskOf(mode)).toBeNull()
    expect(mode.session?.colorAt(10, 10)[3]).toBe(0)
  })
})
