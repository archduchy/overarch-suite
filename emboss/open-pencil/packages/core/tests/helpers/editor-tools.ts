import { expect } from 'bun:test'

import type { Editor } from '@open-pencil/core'
import { EDITOR_TOOLS } from '@open-pencil/core/tools'
import type { SceneNode } from '@open-pencil/scene-graph'
import { compareCodeUnits } from '@open-pencil/std/strings'
import { expectDefined } from '@open-pencil/test-support/assert'

/** The layer without the note of which of its fields were ever edited, which undo keeps. */
function withoutEditMarks(node: SceneNode) {
  return { ...node, source: { ...node.source, editedFields: [] } }
}

const byId = (a: { id: string }, b: { id: string }) => compareCodeUnits(a.id, b.id)

/** Everything of the document a tool can change, to compare before and after. */
function documentState({ graph }: Editor) {
  return structuredClone({
    nodes: [...graph.nodes.values()].map(withoutEditMarks).toSorted(byId),
    variables: [...graph.variables.values()].toSorted(byId),
    collections: [...graph.variableCollections.values()],
    colorSpace: graph.documentColorSpace
  })
}

/** Runs a tool as the app does: what it loads first, then the change as one undo step. */
export async function callEditorTool<Answer = Record<string, unknown>>(
  editor: Editor,
  name: string,
  args: Record<string, unknown>,
  pageId = editor.state.currentPageId
): Promise<Answer> {
  const def = expectDefined(
    EDITOR_TOOLS.find((tool) => tool.name === name),
    name
  )
  const prepared = await def.prepare(editor, args)
  return editor.undo.runBatch(`Agent: ${name}`, () =>
    def.run(editor, args, { pageId }, prepared)
  ) as Answer
}

/** Instances follow their component, and layouts their children, in a microtask of their own. */
const followed = () => Bun.sleep(0)

/** As `callEditorTool`, and checks that one undo takes all of it back and one redo repeats it. */
export async function callUndoable<Answer = Record<string, unknown>>(
  editor: Editor,
  name: string,
  args: Record<string, unknown>,
  pageId?: string
): Promise<Answer> {
  await followed()
  const before = documentState(editor)
  const step = editor.undo.peekUndo()
  const result = await callEditorTool<Answer>(editor, name, args, pageId)
  await followed()
  const after = documentState(editor)
  expect(after).not.toEqual(before)
  expect(editor.undo.undoLabel).toBe(`Agent: ${name}`)
  editor.undoAction()
  await followed()
  expect(documentState(editor)).toEqual(before)
  expect(editor.undo.peekUndo()).toBe(step)
  editor.redoAction()
  await followed()
  expect(documentState(editor)).toEqual(after)
  return result
}

/** A refused call says why and leaves the document and its history as they were. */
export async function expectRefused(
  editor: Editor,
  name: string,
  args: Record<string, unknown>,
  reason: RegExp
): Promise<void> {
  const before = documentState(editor)
  const step = editor.undo.peekUndo()
  let problem: unknown
  try {
    await callEditorTool(editor, name, args)
  } catch (error) {
    problem = error
  }
  expect(problem).toBeInstanceOf(Error)
  expect((problem as Error).message).toMatch(reason)
  expect(documentState(editor)).toEqual(before)
  expect(editor.undo.peekUndo()).toBe(step)
}
