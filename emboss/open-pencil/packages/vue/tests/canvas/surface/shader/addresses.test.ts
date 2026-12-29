import { afterEach, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'
import type { ShaderPreset } from '@open-pencil/scene-graph/shaders'

import { holdShaderAddresses, mayDrawShader } from '#vue/canvas/surface/shader/addresses'
import { shadersUnder } from '#vue/canvas/surface/shader/page'
import { createShaderRasterizer } from '#vue/canvas/surface/shader/rasterizer'

const LOADS: ShaderPreset = {
  components: [{ type: 'ImageTexture', props: { url: 'https://x.example/a.png' } }]
}
const DRAWS: ShaderPreset = { components: [{ type: 'Aurora', props: { color: '#ff0000' } }] }

afterEach(() => holdShaderAddresses(() => false))

/** An editor with a layer painted by each shader. */
function painted() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const editor = createEditor({ graph })
  for (const preset of [LOADS, DRAWS]) {
    const { id } = graph.createNode('RECTANGLE', page, {
      width: 10,
      height: 10,
      fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }]
    })
    editor.setShaderPaint([id], 'fills', 0, preset)
  }
  return {
    editor,
    playing: () => [...shadersUnder(editor, [page]).values()].map(({ preset }) => preset)
  }
}

test('a shader that loads pictures does not play where addresses are held', () => {
  const [own, other] = [painted(), painted()]
  holdShaderAddresses((editor) => editor === other.editor)
  expect(own.playing()).toEqual([LOADS, DRAWS])
  expect(other.playing()).toEqual([DRAWS])
  expect(mayDrawShader(other.editor, LOADS)).toBe(false)
})

test('nor is a new frame of it drawn', async () => {
  // Other tests put a navigator of their own in place, or leave none.
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { value: { gpu: {} }, configurable: true })
  try {
    const rasterizer = createShaderRasterizer((preset) => preset !== LOADS)
    expect(await rasterizer?.render(LOADS, { width: 1, height: 1 })).toBeNull()
  } finally {
    if (before) Object.defineProperty(globalThis, 'navigator', before)
    else Reflect.deleteProperty(globalThis, 'navigator')
  }
})
