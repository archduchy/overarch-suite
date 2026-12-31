import { describe, expect, test } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'

import { readHTMLDocument } from '#core/io/formats/html/import'

const BOX = 'body { margin: 0 } div { box-sizing: border-box; width: 100px; height: 60px }'

async function imported(css: string, body: string) {
  const { graph, dropped } = await readHTMLDocument(`<style>${BOX} ${css}</style>${body}`, {
    readAsset: async () => null
  })
  return { graph, dropped, layers: graph.getChildren(graph.getPages()[0].id) }
}

describe('a gradient behind a border', () => {
  test('is the box’s own fill, with no pattern of its copies', async () => {
    const { graph, layers } = await imported(
      `div { border: 4px solid #000; border-radius: 12px; background: linear-gradient(90deg, red, blue) }`,
      '<div></div>'
    )
    const [box] = layers
    expect(box.fills.map(({ type }) => type)).toEqual(['GRADIENT_LINEAR'])
    expect(graph.getChildren(box.id)).toEqual([])
    // It runs from the inside of one border to the inside of the other, as CSS places it.
    const transform = expectDefined(box.fills[0].gradientTransform, 'the gradient')
    const at = (x: number) => transform.m00 * (x / 100) + transform.m01 * 0.5 + transform.m02
    expect(at(4)).toBeCloseTo(0)
    expect(at(96)).toBeCloseTo(1)
  })

  test('still repeats where the border lets its copies show', async () => {
    const { graph, layers } = await imported(
      `div { border: 4px dashed #000; background: linear-gradient(red, blue) }`,
      '<div></div>'
    )
    expect(layers[0].fills).toEqual([])
    expect(graph.getChildren(layers[0].id)).toHaveLength(1)
  })
})

describe('an HTML import', () => {
  test('names a layer with its data-name before its id and class', async () => {
    const { layers } = await imported(
      '',
      '<div data-name="Buy button" id="buy" class="btn"></div><div data-name=" " id="sell"></div>'
    )
    expect(layers.map(({ name }) => name)).toEqual(['Buy button', 'sell'])
  })

  test('tells what the page shows that the layers do not', async () => {
    const { dropped } = await imported(
      `.a { filter: blur(3px); clip-path: circle(20px) } .b { background: url(nope.png) no-repeat }
       .c { background: linear-gradient(red, blue) } .d { display: none; filter: blur(1px) }`,
      '<div class="a"></div><div class="b"></div><div class="c"></div><div class="d"></div>'
    )
    expect(
      dropped.map(({ layer, css }) => [layer, css.replace(/openpencil-asset:\/+/, '')])
    ).toEqual([
      ['a', 'filter: blur(3px)'],
      ['a', 'clip-path: circle(20px)'],
      ['b', 'background-image: url("nope.png")']
    ])
  })
})
