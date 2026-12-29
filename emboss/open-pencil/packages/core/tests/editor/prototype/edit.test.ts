import { afterEach, describe, expect, test } from 'bun:test'

import type { SceneNode } from '@open-pencil/scene-graph'
import { linkTargets } from '@open-pencil/scene-graph/prototype'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditor, ReadOnlyDocumentError } from '#core/editor'

type Editor = ReturnType<typeof createEditor>
const opened: Editor[] = []
afterEach(() => {
  for (const editor of opened.splice(0)) editor.dispose()
})

/** Three screens on a page, the first with two buttons. */
function setup() {
  const editor = createEditor()
  opened.push(editor)
  const page = editor.state.currentPageId
  const screen = (name: string, x: number) =>
    editor.graph.createNode('FRAME', page, { name, x, width: 100, height: 200 }).id
  const home = screen('Home', 0)
  const button = (name: string) => editor.graph.createNode('RECTANGLE', home, { name }).id
  return {
    editor,
    home,
    detail: screen('Detail', 200),
    done: screen('Done', 400),
    first: button('First'),
    second: button('Second')
  }
}

const layer = (editor: Editor, id: string): SceneNode => expectDefined(editor.graph.getNode(id))

describe('prototype edits', () => {
  test('connecting layers links each and starts a flow, as one undo step', () => {
    const { editor, home, detail, first, second } = setup()
    expect(editor.connectLayers([first, second], detail)).toBe(true)
    expect(linkTargets(layer(editor, first))).toEqual([detail])
    expect(linkTargets(layer(editor, second))).toEqual([detail])
    expect(layer(editor, home).flowStart).toEqual({ name: 'Flow 1', description: '' })
    editor.undo.undo()
    expect(layer(editor, first).interactions).toEqual([])
    expect(layer(editor, home).flowStart).toBeNull()
    editor.undo.redo()
    expect(linkTargets(layer(editor, second))).toEqual([detail])
  })

  test('a screen a flow already reaches starts no flow of its own', () => {
    const { editor, detail, done, first } = setup()
    editor.connectLayers([first], detail)
    editor.connectLayers([detail], done)
    expect(layer(editor, detail).flowStart).toBeNull()
  })

  test('a link to a layer of the same screen scrolls to it', () => {
    const { editor, first, second } = setup()
    editor.connectLayers([first], second)
    expect(layer(editor, first).interactions[0].actions[0]).toMatchObject({
      navigation: 'SCROLL_TO',
      transition: { style: 'SCROLL_ANIMATE' }
    })
  })

  test('an interaction is changed and removed at its place, each undone exactly', () => {
    const { editor, detail, first } = setup()
    editor.connectLayers([first], detail)
    editor.addInteraction([first])
    editor.updateInteraction([first], 1, (current) => ({
      ...current,
      trigger: { type: 'ON_KEY_DOWN', keyCodes: [13] },
      actions: [{ type: 'BACK' }]
    }))
    editor.removeInteraction([first], 0)
    const [left] = layer(editor, first).interactions
    expect(left).toMatchObject({ trigger: { keyCodes: [13] }, actions: [{ type: 'BACK' }] })
    editor.undo.undo()
    expect(layer(editor, first).interactions).toHaveLength(2)
    editor.undo.undo()
    expect(layer(editor, first).interactions[1].trigger).toEqual({ type: 'ON_CLICK' })
  })

  test('screens duplicated together link to each other, one alone to the original', () => {
    const { editor, home, detail, first } = setup()
    editor.connectLayers([first], detail)
    editor.select([home, detail])
    editor.duplicateSelected()
    const [homeCopy, detailCopy] = [...editor.state.selectedIds]
    const [buttonCopy] = editor.graph.getChildren(homeCopy)
    expect(linkTargets(buttonCopy)).toEqual([detailCopy])
    expect(linkTargets(layer(editor, first))).toEqual([detail])
    editor.select([home])
    editor.duplicateSelected()
    const [alone] = [...editor.state.selectedIds]
    expect(linkTargets(editor.graph.getChildren(alone)[0])).toEqual([detail])
  })

  test('deleting a target leaves the link for undo to bring back', () => {
    const { editor, detail, first } = setup()
    editor.connectLayers([first], detail)
    editor.select([detail])
    editor.deleteSelected()
    expect(editor.graph.getNode(detail)).toBeUndefined()
    expect(linkTargets(layer(editor, first))).toEqual([detail])
    editor.undo.undo()
    expect(layer(editor, detail).name).toBe('Detail')
    expect(linkTargets(layer(editor, first))).toEqual([detail])
  })

  test('flows, scrolling and overlay settings are each undone', () => {
    const { editor, home, detail } = setup()
    editor.addFlowStart([home, detail])
    expect(layer(editor, detail).flowStart?.name).toBe('Flow 2')
    editor.updateFlowStart([home], { name: 'Sign up' })
    editor.setScrollDirection([home], 'VERTICAL')
    editor.setOverlaySettings([detail], { closeOnClickOutside: true })
    expect(layer(editor, detail).overlaySettings).toEqual({
      position: 'CENTER',
      closeOnClickOutside: true,
      background: null
    })
    for (let step = 0; step < 4; step++) editor.undo.undo()
    expect(layer(editor, home)).toMatchObject({ flowStart: null, scrollDirection: 'NONE' })
    expect(layer(editor, detail)).toMatchObject({ flowStart: null, overlaySettings: null })
  })

  test("an instance takes its component's interactions until it is given its own", () => {
    const { editor, home, detail, done } = setup()
    const page = editor.state.currentPageId
    const component = editor.graph.createNode('COMPONENT', page, { name: 'Card', x: 600 })
    const body = editor.graph.createNode('RECTANGLE', component.id, { name: 'Body' })
    const instance = expectDefined(editor.graph.createInstance(component.id, home))
    const [copy] = editor.graph.getChildren(instance.id)
    editor.connectLayers([component.id, body.id], detail)
    editor.flushComponentSync()
    expect(linkTargets(layer(editor, instance.id))).toEqual([detail])
    expect(linkTargets(layer(editor, copy.id))).toEqual([detail])
    editor.retargetLink(copy.id, 0, [0], done)
    editor.addInteraction([body.id])
    editor.flushComponentSync()
    expect(layer(editor, copy.id).interactions).toHaveLength(1)
    expect(linkTargets(layer(editor, copy.id))).toEqual([done])
  })

  test('a read-only document refuses them', () => {
    const { editor, detail, first } = setup()
    editor.setReadOnly(true)
    expect(() => editor.connectLayers([first], detail)).toThrow(ReadOnlyDocumentError)
    expect(layer(editor, first).interactions).toEqual([])
  })
})
