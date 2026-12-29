import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { getEditingTextId } from '#tests/helpers/store'

const editor = useEditorSetupWithClear()

/** Clicks with the text tool, which starts a new text layer, and types `typed`. */
async function typeNewText(typed: string) {
  await editor.page.keyboard.press('t')
  await editor.canvas.click(300, 200)
  await expect.poll(() => getEditingTextId(editor.page)).not.toBeNull()
  await editor.page.keyboard.type(typed)
}

/** The text being edited, and its paragraphs' list types. */
function editedText() {
  return editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = store.state.editingTextId
    const node = id ? store.graph.getNode(id) : undefined
    return node && { text: node.text, lists: node.textParagraphs.map((style) => style.listType) }
  })
}

test('Tab types a tab and Shift+Tab nothing, and typing goes on after both', async () => {
  await typeNewText('ab')
  await editor.page.keyboard.press('Tab')
  await editor.page.keyboard.type('c')
  await editor.page.keyboard.press('Shift+Tab')
  await editor.page.keyboard.type('d')
  await expect.poll(editedText).toEqual({ text: 'ab\tcd', lists: [] })
})

test('`- ` starts a list in a design, which one undo turns back into the characters', async () => {
  await typeNewText('- ')
  await expect.poll(editedText).toEqual({ text: '', lists: ['UNORDERED'] })
  await editor.canvas.undo()
  await expect.poll(editedText).toEqual({ text: '- ', lists: [] })
})
