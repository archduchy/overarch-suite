import { expect, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { colorToHex, parseColor } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { formatVariableFormula, parseVariableFormula } from '@open-pencil/scene-graph/variables'
import { expectDefined } from '@open-pencil/test-support/assert'

const SOURCES = [
  'darken({piece}, 40)',
  'mix(lighten({piece}, 20), #112233, {share})',
  'if({share} > 10, saturate({piece}, -50), fade({piece}, 30))'
]

async function saved() {
  await initCodec()
  const graph = new SceneGraph()
  const { id, defaultModeId: mode } = graph.createCollection('Piece')
  graph.createVariable('piece', 'COLOR', id, parseColor('#C0392B'))
  graph.createVariable('share', 'FLOAT', id, 25)
  for (const source of SOURCES) {
    const shade = graph.createVariable(source, 'COLOR', id, parseColor('#000000'))
    shade.valuesByMode[mode] = parseVariableFormula(graph, shade.id, mode, source).value
  }
  return { graph, bytes: Uint8Array.from(await exportFigFile(graph)) }
}

test('shades of a color survive a .fig save and follow the color after it', async () => {
  const { graph, bytes } = await saved()
  const opened = await parseFigFile(bytes.buffer)
  const named = (of: SceneGraph, name: string) =>
    expectDefined(
      [...of.variables.values()].find((variable) => variable.name === name),
      name
    )
  for (const source of SOURCES) {
    const shade = named(opened, source)
    const [value] = Object.values(shade.valuesByMode)
    expect(formatVariableFormula(opened, value)).toBe(source)
    expect(opened.resolveVariable(shade.id)).toEqual(
      expect.objectContaining({ r: expect.closeTo(shown(graph, source).r, 4) })
    )
  }
  const before = colorToHex(shown(opened, SOURCES[0]))
  const piece = named(opened, 'piece')
  piece.valuesByMode[Object.keys(piece.valuesByMode)[0]] = parseColor('#2B6CC0')
  expect(colorToHex(shown(opened, SOURCES[0]))).not.toBe(before)

  function shown(of: SceneGraph, name: string) {
    return of.resolveVariable(named(of, name).id) as Color
  }
})

test('the file holds only functions Figma has, and the color as it looks', async () => {
  const { graph, bytes } = await saved()
  const { nodeChanges } = parseFigBuffer(bytes.buffer)
  const record = expectDefined(
    nodeChanges.find(({ type, name }) => type === 'VARIABLE' && name === SOURCES[0]),
    'record'
  )
  const [entry] = expectDefined(record.variableDataValues?.entries, 'entries')
  const { expressionFunction, expressionArguments } = expectDefined(
    entry.variableData.value?.expressionValue,
    'expression'
  )
  expect(expressionFunction).toBe('TERNARY')
  const shade = [...graph.variables.values()].find(({ name }) => name === SOURCES[0])
  const looks = graph.resolveVariable(shade?.id ?? '') as Color
  const written = expectDefined(expressionArguments?.[1].value?.colorValue, 'color')
  expect(colorToHex({ ...written })).toBe(colorToHex(looks))
})
