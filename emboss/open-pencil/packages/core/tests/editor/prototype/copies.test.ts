import { afterEach, describe, expect, test } from 'bun:test'

import type { SceneNode } from '@open-pencil/scene-graph'
import { defaultInteraction, linkTargets } from '@open-pencil/scene-graph/prototype'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditor } from '#core/editor'

type Editor = ReturnType<typeof createEditor>
const opened: Editor[] = []
afterEach(() => {
  for (const editor of opened.splice(0)) editor.dispose()
})

function open(): Editor {
  const editor = createEditor()
  opened.push(editor)
  return editor
}

const layer = (editor: Editor, id: string): SceneNode => expectDefined(editor.graph.getNode(id))
const pages = (editor: Editor) => editor.state.currentPageId

/** What copying the layers puts on the clipboard: its HTML, and the snapshot this window keeps. */
async function copy(editor: Editor, ids: string[]) {
  editor.select(ids)
  const { html, snapshot } = await editor.prepareCopy()
  return { html, snapshot: expectDefined(snapshot) }
}

/** Two screens going to each other: a button on Home to Detail, and Detail itself to Home. */
function linkedScreens(type: 'FRAME' | 'COMPONENT' = 'FRAME') {
  const editor = open()
  const screen = (name: string, x: number, kind: SceneNode['type'] = 'FRAME') =>
    editor.graph.createNode(kind, pages(editor), { name, x, width: 100, height: 200 }).id
  const home = screen('Home', 0)
  const detail = screen('Detail', 200, type)
  const button = editor.graph.createNode('RECTANGLE', home, {
    name: 'Button',
    interactions: [defaultInteraction('go', detail)]
  }).id
  editor.graph.updateNode(detail, { interactions: [defaultInteraction('back', home)] })
  return { editor, home, detail, button }
}

const targetsOfFirstChild = (editor: Editor, id: string) =>
  linkTargets(editor.graph.getChildren(id)[0])

describe('links of pasted screens', () => {
  test('go to each other when both are pasted, in one undo step', async () => {
    const { editor, home, detail, button } = linkedScreens()
    await editor.pasteSnapshot((await copy(editor, [home, detail])).snapshot)
    const [homeCopy, detailCopy] = [...editor.state.selectedIds]
    expect(homeCopy).not.toBe(home)
    expect(targetsOfFirstChild(editor, homeCopy)).toEqual([detailCopy])
    expect(linkTargets(layer(editor, detailCopy))).toEqual([homeCopy])
    expect(linkTargets(layer(editor, button))).toEqual([detail])
    editor.undo.undo()
    expect(editor.graph.getNode(homeCopy)).toBeUndefined()
    editor.undo.redo()
    expect(targetsOfFirstChild(editor, homeCopy)).toEqual([detailCopy])
  })

  test('go to each other after both are cut', async () => {
    const { editor, home, detail } = linkedScreens()
    const { snapshot } = await copy(editor, [home, detail])
    editor.deleteSelected()
    await editor.pasteSnapshot(snapshot)
    const [homeCopy, detailCopy] = [...editor.state.selectedIds]
    expect(targetsOfFirstChild(editor, homeCopy)).toEqual([detailCopy])
    expect(linkTargets(layer(editor, detailCopy))).toEqual([homeCopy])
  })

  test('keep a target left out of the clipboard in the same document', async () => {
    const { editor, home, detail } = linkedScreens()
    await editor.pasteSnapshot((await copy(editor, [home])).snapshot)
    const [homeCopy] = [...editor.state.selectedIds]
    expect(targetsOfFirstChild(editor, homeCopy)).toEqual([detail])
  })

  test('go to the instance a component pastes as', async () => {
    const { editor, home, detail } = linkedScreens('COMPONENT')
    await editor.pasteSnapshot((await copy(editor, [home, detail])).snapshot)
    const [homeCopy, detailCopy] = [...editor.state.selectedIds]
    expect(layer(editor, detailCopy).type).toBe('INSTANCE')
    expect(targetsOfFirstChild(editor, homeCopy)).toEqual([detailCopy])
  })

  test('in another document go to the copies, and nowhere without one', async () => {
    const { editor, home, detail } = linkedScreens()
    const both = (await copy(editor, [home, detail])).snapshot
    const one = (await copy(editor, [home])).snapshot

    const other = open()
    await other.pasteSnapshot(both)
    const [homeCopy, detailCopy] = [...other.state.selectedIds]
    expect(targetsOfFirstChild(other, homeCopy)).toEqual([detailCopy])
    await other.pasteSnapshot(one)
    const [alone] = [...other.state.selectedIds]
    const [button] = other.graph.getChildren(alone)
    expect(button.interactions).toHaveLength(1)
    expect(linkTargets(button)).toEqual([])
  })
})

describe('links pasted from another window', () => {
  test('go to the copies, and nowhere without one', async () => {
    const { editor, home, detail } = linkedScreens()
    const both = (await copy(editor, [home, detail])).html
    const one = (await copy(editor, [home])).html
    const other = open()
    await other.pasteFromHTML(both)
    const copies = [...other.state.selectedIds].map((id) => layer(other, id))
    const homeCopy = expectDefined(copies.find(({ name }) => name === 'Home'))
    const detailCopy = expectDefined(copies.find(({ name }) => name === 'Detail'))
    expect(targetsOfFirstChild(other, homeCopy.id)).toEqual([detailCopy.id])
    expect(linkTargets(detailCopy)).toEqual([homeCopy.id])
    await other.pasteFromHTML(one)
    const [alone] = [...other.state.selectedIds]
    const targets = targetsOfFirstChild(other, alone)
    expect(targets.filter((id) => !other.graph.getNode(id))).toEqual([])
  })
})

describe('flows of copied screens', () => {
  const flowOf = (editor: Editor, id: string) => layer(editor, id).flowStart?.name

  /** Home starting a flow, and what copying it holds. */
  function flow() {
    const { editor, home, detail } = linkedScreens()
    editor.graph.updateNode(home, { flowStart: { name: 'Flow 1', description: 'Buy' } })
    return { editor, home, detail }
  }

  test('get the next free name when duplicated, in one undo step', () => {
    const { editor, home } = flow()
    editor.select([home])
    editor.duplicateSelected()
    const [copyId] = [...editor.state.selectedIds]
    expect(layer(editor, copyId).flowStart).toEqual({ name: 'Flow 2', description: 'Buy' })
    expect(flowOf(editor, home)).toBe('Flow 1')
    editor.undo.undo()
    expect(editor.graph.getNode(copyId)).toBeUndefined()
    editor.undo.redo()
    expect(flowOf(editor, copyId)).toBe('Flow 2')
  })

  test('each get their own when the section around them is duplicated', () => {
    const { editor, home, detail } = flow()
    const section = editor.graph.createNode('SECTION', pages(editor), {
      width: 400,
      height: 300
    }).id
    editor.graph.reparentNode(home, section)
    editor.graph.reparentNode(detail, section)
    editor.graph.updateNode(detail, { flowStart: { name: 'Checkout', description: '' } })
    editor.select([section])
    editor.duplicateSelected()
    const [copyId] = [...editor.state.selectedIds]
    const names = editor.graph.getChildren(copyId).map((node) => node.flowStart?.name)
    expect(names).toEqual(['Flow 2', 'Flow 3'])
  })

  test('get the next free name when pasted beside the original, and keep it when cut', async () => {
    const { editor, home } = flow()
    const { snapshot } = await copy(editor, [home])
    await editor.pasteSnapshot(snapshot)
    expect(flowOf(editor, [...editor.state.selectedIds][0])).toBe('Flow 2')
    editor.undo.undo()
    editor.select([home])
    editor.deleteSelected()
    await editor.pasteSnapshot(snapshot)
    expect(flowOf(editor, [...editor.state.selectedIds][0])).toBe('Flow 1')
  })
})
