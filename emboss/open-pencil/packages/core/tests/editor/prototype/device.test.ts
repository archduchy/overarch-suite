import { afterEach, describe, expect, test } from 'bun:test'

import type { PrototypeDevice } from '@open-pencil/scene-graph/prototype'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditor } from '#core/editor'

type Editor = ReturnType<typeof createEditor>
const opened: Editor[] = []
afterEach(() => {
  for (const editor of opened.splice(0)) editor.dispose()
})

const PHONE: PrototypeDevice = {
  type: 'PRESET',
  size: { width: 200, height: 400 },
  presetIdentifier: 'iphone-16',
  rotation: 'NONE'
}
const WINDOW = { width: 800, height: 600 }

function setup() {
  const editor = createEditor()
  opened.push(editor)
  const pageId = editor.state.currentPageId
  const home = editor.graph.createNode('FRAME', pageId, { width: 100, height: 200 }).id
  const device = () => editor.graph.getNode(pageId)?.prototypeDevice
  return { editor, pageId, home, device }
}

describe("a page's device", () => {
  test('is set in one undo step each, and none that could not be drawn', () => {
    const { editor, device } = setup()
    expect(device()).toBeNull()
    expect(editor.setPrototypeDevice(PHONE)).toBe(true)
    expect(editor.setPrototypeDevice({ ...PHONE })).toBe(false)
    expect(editor.setPrototypeDevice({ ...PHONE, rotation: 'CCW_90' })).toBe(true)
    const size = { width: Number.NaN, height: 5 }
    expect(editor.setPrototypeDevice({ type: 'CUSTOM', size, rotation: 'NONE' })).toBe(false)
    expect(device()?.rotation).toBe('CCW_90')
    editor.undoAction()
    expect(device()).toEqual(PHONE)
    editor.undoAction()
    expect(device()).toBeNull()
    editor.redoAction()
    expect(device()).toEqual(PHONE)
  })

  test('has a colour around it, set in one undo step each and drawn when it plays', () => {
    const { editor, pageId, home } = setup()
    const background = () => editor.graph.getNode(pageId)?.prototypeBackground
    const grey = { r: 0.2, g: 0.2, b: 0.2, a: 1 }
    expect(background()).toBeNull()
    expect(editor.setPrototypeBackground(grey)).toBe(true)
    expect(editor.setPrototypeBackground({ ...grey })).toBe(false)
    expect(editor.setPrototypeBackground({ ...grey, r: Number.NaN })).toBe(false)
    expect(editor.setPrototypeBackground({ ...grey, r: 2 })).toBe(false)
    expect(editor.setPrototypeBackground({ ...grey, a: 0.5 })).toBe(true)
    editor.undoAction()
    expect(background()).toEqual(grey)
    editor.presentPrototype(home)
    expect(editor.prototypeScene().background).toEqual(grey)
    editor.stopPrototype()
    editor.undoAction()
    expect(background()).toBeNull()
    editor.redoAction()
    expect(background()).toEqual(grey)
  })

  test('plays, is hidden and shown again, and says where the screen is in every size', () => {
    const { editor, home } = setup()
    editor.setPrototypeDevice(PHONE)
    editor.fitPrototype(WINDOW)
    editor.presentPrototype(home)
    expect(editor.prototypeViewed()).toEqual({ sizing: 'FIT', device: 'shown' })
    expect(editor.prototypeScene().view?.device?.screen).toEqual({ width: 200, height: 400 })
    // The 100 px screen is in the middle of the device's 200, itself in the window's middle.
    const fitted = expectDefined(editor.prototypePlacement())
    expect(fitted.x + 50 * fitted.scale).toBeCloseTo(400)
    editor.setPrototypeView({ sizing: 'FILL' })
    const filled = expectDefined(editor.prototypePlacement())
    expect(filled.scale).toBeGreaterThan(1)
    expect(filled.x + 50 * filled.scale).toBeCloseTo(400)
    editor.setPrototypeView({ hideDevice: true, sizing: 'FIT' })
    expect(editor.prototypeViewed()).toEqual({ sizing: 'FIT', device: 'hidden' })
    expect(editor.prototypePlacement()).toEqual({ x: 350, y: 200, scale: 1 })
    editor.setPrototypeView({ sizing: 'FIT_WIDTH' })
    expect(editor.prototypeViewed().sizing).toBe('FIT_WIDTH')
    editor.setPrototypeView({ hideDevice: false })
    expect(editor.prototypeViewed()).toEqual({ sizing: 'FIT', device: 'shown' })
    editor.setPrototypeView({ hideDevice: true })
    editor.restartPrototype()
    expect(editor.prototypeViewed().device).toBe('hidden')
    editor.stopPrototype()
    editor.presentPrototype(home)
    expect(editor.prototypeViewed().device).toBe('shown')
  })

  test('is brought into a window smaller than it', () => {
    const { editor, home } = setup()
    editor.setPrototypeDevice(PHONE)
    editor.fitPrototype({ width: 300, height: 200 })
    editor.presentPrototype(home)
    expect(editor.panPrototype({ x: 0, y: 50 })).toBe(false)
    editor.setPrototypeView({ sizing: 'ACTUAL' })
    const { y } = expectDefined(editor.prototypePlacement())
    expect(editor.panPrototype({ x: 0, y: 50 })).toBe(true)
    expect(editor.prototypePlacement()?.y).toBe(y + 50)
    editor.panPrototype({ x: 0, y: 9000 })
    expect(editor.panPrototype({ x: 0, y: 1 })).toBe(false)
  })

  test('fills the window for Presentation, without a device', () => {
    const { editor, home } = setup()
    editor.setPrototypeDevice({ type: 'PRESENTATION', rotation: 'NONE' })
    editor.fitPrototype(WINDOW)
    editor.presentPrototype(home)
    expect(editor.prototypeViewed()).toEqual({ sizing: 'FILL', device: 'none' })
    expect(editor.prototypePlacement()).toEqual({ x: 250, y: 0, scale: 3 })
  })
})
