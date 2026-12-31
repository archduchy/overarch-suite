import { beforeAll, describe, expect, test } from 'bun:test'

import { loadInterRegular } from '#core-tests/helpers/flatten'
import { getTool, setupToolTest } from '#core-tests/helpers/tools'

import { graphOf } from '#core/figma-api/graph'

beforeAll(loadInterRegular)

function textWith(props: { fontFamily: string; text: string }) {
  const { figma } = setupToolTest()
  const text = figma.createText()
  graphOf(figma).updateNode(text.id, { name: 'Label', ...props })
  return { figma, id: text.id }
}

describe('tools say when a text outline is not drawn', () => {
  test('set_stroke names the font that is missing', async () => {
    const { figma, id } = textWith({ fontFamily: 'No Such Font', text: 'Hi' })
    const result = await getTool('set_stroke').execute(figma, { id, color: '#000000' })
    expect(result).toMatchObject({
      note: `The outline of text "Label" (${id}) is not drawn: its font "No Such Font" is not loaded or not installed.`
    })
  })

  test('set_stroke says nothing for text it can outline', async () => {
    const { figma, id } = textWith({ fontFamily: 'Inter', text: 'Hi' })
    const result = await getTool('set_stroke').execute(figma, { id, color: '#000000' })
    expect(result).not.toHaveProperty('note')
  })

  test('render and export_image list each such text', async () => {
    const { figma } = setupToolTest()
    const made = await getTool('render').execute(figma, {
      jsx: '<Frame w={90} h={40}><Text name="Label" font="No Such Font" stroke="#000" strokeWidth={2}>Hi</Text></Frame>'
    })
    const notes = [expect.stringContaining('The outline of text "Label"')]
    expect(made).toMatchObject({ notes })
    figma.exportImage = async () => new Uint8Array([1])
    const { id } = made as { id: string }
    expect(await getTool('export_image').execute(figma, { ids: [id] })).toMatchObject({ notes })
  })
})
