import { describe, expect, test } from 'bun:test'

import { refused } from '#core-tests/helpers/tools'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { SceneGraph } from '@open-pencil/scene-graph'
import { commentAnchor } from '@open-pencil/scene-graph/comments'

import { addComment, getComments, replyToComment, resolveComment } from '#core/tools/comments'

interface Listed {
  comments: { id: string; resolved: boolean; replies: { author: string }[] }[]
}

function isListed(value: unknown): value is Listed {
  return typeof value === 'object' && value !== null && 'comments' in value
}

async function list(figma: FigmaAPI, includeResolved?: boolean): Promise<Listed['comments']> {
  const result = await getComments.execute(figma, { includeResolved })
  if (!isListed(result)) throw new Error(`Unexpected result: ${JSON.stringify(result)}`)
  return result.comments
}

describe('comment tools', () => {
  test('agents read open comments, reply, and resolve them', async () => {
    const figma = new FigmaAPI(new SceneGraph())
    await addComment.execute(figma, { text: 'Align the button', x: 20, y: 30, author: 'Dana' })
    const [comment] = await list(figma)
    if (!comment) throw new Error('No comment listed')

    await replyToComment.execute(figma, { id: comment.id, text: 'Aligned to the card edge' })
    await resolveComment.execute(figma, { id: comment.id })

    expect(await list(figma)).toEqual([])
    const [resolved] = await list(figma, true)
    expect(resolved).toMatchObject({
      id: comment.id,
      resolved: true,
      replies: [{ author: 'Agent' }]
    })
  })

  test('a pin at a nested layer is kept on its top-level frame and moves with that', async () => {
    const graph = new SceneGraph()
    const figma = new FigmaAPI(graph)
    const [frame, button] = [figma.createFrame(), figma.createRectangle()]
    frame.appendChild(button)
    Object.assign(button, { x: 30, y: 40 })
    await addComment.execute(figma, { text: 'Too close', node: button.id, x: 5, y: 5 })
    const pin = async () => (await list(figma))[0]
    expect(await pin()).toMatchObject({ node: { id: frame.id }, position: { x: 35, y: 45 } })

    // A person's click on the button, which names no layer, keeps its pin on the same one.
    const [page] = graph.getPages()
    expect(commentAnchor(graph, page.id, { x: 35, y: 45 })).toMatchObject({
      nodeId: frame.id,
      offsetX: 35,
      offsetY: 45
    })
    button.x = 60
    expect(await pin()).toMatchObject({ position: { x: 35, y: 45 } })
    frame.x = 100
    expect(await pin()).toMatchObject({ position: { x: 135, y: 45 } })
  })

  test('an unknown comment is reported, not created', async () => {
    const figma = new FigmaAPI(new SceneGraph())
    expect(await refused(() => resolveComment.execute(figma, { id: 'c_missing' }))).toEqual({
      error: 'No comment c_missing'
    })
    expect(await list(figma, true)).toEqual([])
  })
})
