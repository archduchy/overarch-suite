import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor } from '#core/editor'

type Editor = ReturnType<typeof createEditor>
const opened: Editor[] = []
afterEach(() => {
  for (const editor of opened.splice(0)) editor.dispose()
})

function setup() {
  const editor = createEditor()
  opened.push(editor)
  const page = editor.state.currentPageId
  const screen = (x: number) =>
    editor.graph.createNode('FRAME', page, { x, width: 100, height: 200 }).id
  const [home, detail, loose] = [screen(0), screen(200), screen(400)]
  const button = editor.graph.createNode('RECTANGLE', home, { width: 20, height: 20 }).id
  return { editor, home, detail, loose, button }
}

describe('playing a prototype in the editor', () => {
  test('starts at the flow, follows clicks, restarts, and ends', () => {
    const { editor, home, detail, button } = setup()
    editor.connectLayers([button], detail)
    editor.clearSelection()
    expect(editor.presentPrototype()).toBe(true)
    expect(editor.state.prototype).toEqual({
      startId: home,
      screenIds: [home, detail],
      screenId: home
    })
    expect(editor.prototypeClickable({ x: 5, y: 5 })).toBe(true)
    editor.prototypePointerDown({ x: 90, y: 90 })
    expect(editor.prototypePointerUp({ x: 90, y: 90 })).toBe('missed')
    editor.prototypePointerDown({ x: 5, y: 5 })
    expect(editor.prototypePointerUp({ x: 5, y: 5 })).toBe('played')
    expect(editor.state.prototype?.screenId).toBe(detail)
    editor.restartPrototype()
    expect(editor.state.prototype?.screenId).toBe(home)
    editor.stopPrototype()
    expect(editor.state.prototype).toBeNull()
    expect(editor.prototypeScene().surfaces).toEqual([])
  })

  test('starts at the selected screen, plays every screen when none is linked, and read-only', () => {
    const { editor, home, detail, loose } = setup()
    editor.select([loose])
    editor.setReadOnly(true)
    expect(editor.presentPrototype()).toBe(true)
    expect(editor.state.prototype).toEqual({
      startId: loose,
      screenIds: [home, detail, loose],
      screenId: loose
    })
    expect(editor.stepPrototype(-1)).toBe(true)
    expect(editor.state.prototype?.screenId).toBe(detail)
  })

  test('has nothing to play on a page without screens', () => {
    const editor = createEditor()
    opened.push(editor)
    expect(editor.presentPrototype()).toBe(false)
    expect(editor.state.prototype).toBeNull()
  })
})
