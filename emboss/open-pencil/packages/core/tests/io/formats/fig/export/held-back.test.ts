/**
 * What the app no longer puts in a layer by itself, because it is no font's name, no part of a
 * color, or too much for a spec to draw: the file saved then loses none of it.
 */
import { expect, setDefaultTimeout, test } from 'bun:test'

import { open } from '#core-tests/helpers/fig/archive'
import { WAYS } from '#core-tests/helpers/fig/resave'

import { exportFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import {
  createSpecNode,
  readSpecMarkdown,
  redrawSpecTokens,
  renderSpecMarkdown
} from '@open-pencil/core/specs'
import {
  drawingAllowance,
  limitFollowedDrawing,
  SceneGraph,
  type SceneNode
} from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import { reconcileVariableLayouts } from '#core/layout/variables'

setDefaultTimeout(60_000)

const named = (graph: SceneGraph, name: string): SceneNode =>
  expectDefined(
    [...graph.getAllNodes()].find((node) => node.name === name),
    name
  )
const valueOf = (graph: SceneGraph, name: string) => {
  const variable = [...graph.variables.values()].find((one) => one.name === name)
  return Object.values(expectDefined(variable, name).valuesByMode)[0]
}

/** Saves a document and opens the file, `times` over; what is open last. */
async function resaved(graph: SceneGraph, way: (typeof WAYS)[number], times = 2) {
  let current = graph
  for (let time = 0; time < times; time++) {
    if (way === 'whole') releaseFigArchive(current)
    current = await open(await exportFigFile(current))
    populateAllFigPages(current)
    // So that a patched save has something to write.
    const page = current.getPages()[0]
    current.updateNode(page.id, { name: `${page.name}.` })
  }
  return current
}

test.each(WAYS)('a bound font name no font has, by a %s save', async (way) => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const fonts = graph.createCollection('Fonts')
  const names = { fits: 'F'.repeat(128), long: 'G'.repeat(129), text: 'word '.repeat(5000).trim() }
  for (const [name, value] of Object.entries(names)) {
    const variable = graph.createVariable(name, 'STRING', fonts.id, value)
    const face = { name: `is ${name}`, text: 'Hi', fontFamily: 'Roboto' }
    const node = graph.createNode('TEXT', page, face)
    graph.bindVariable(node.id, 'fontFamily', variable.id)
    reconcileVariableLayouts(graph, { variables: [variable.id] })
  }
  const families = () => Object.keys(names).map((name) => named(graph, `is ${name}`).fontFamily)
  expect(families()).toEqual([names.fits, 'Roboto', 'Roboto'])

  const again = await resaved(graph, way)
  for (const [name, value] of Object.entries(names)) {
    expect(valueOf(again, name)).toBe(value)
    const node = named(again, `is ${name}`)
    expect(node.fontFamily).toBe(name === 'fits' ? value : 'Roboto')
    expect(again.variables.get(String(node.boundVariables.fontFamily))?.name).toBe(name)
  }
})

test('a color with more than a color in it makes the same file as one without', async () => {
  const save = async (extra: object) => {
    const graph = new SceneGraph()
    const colors = graph.createCollection('Colors')
    const value = { r: 0.2, g: 0.4, b: 0.6, a: 0.5, ...extra }
    const variable = graph.createVariable('Brand', 'COLOR', colors.id, value)
    const black = { r: 0, g: 0, b: 0, a: 1 }
    const node = graph.createNode('RECTANGLE', graph.getPages()[0].id, {
      name: 'Filled',
      fills: [{ type: 'SOLID', color: black, opacity: 1, visible: true }]
    })
    graph.bindVariable(node.id, 'fills/0/color', variable.id)
    const [fill] = node.fills
    expect(fill.color).toEqual({ r: 0.2, g: 0.4, b: 0.6, a: 1 })
    expect(fill.opacity).toBe(0.5)
    const again = await resaved(graph, 'whole')
    return [named(again, 'Filled').fills, valueOf(again, 'Brand')]
  }
  expect(await save({ more: 'word '.repeat(5000), space: 'x' })).toEqual(await save({}))
})

test.each(WAYS)('a spec that came to too much to draw again, by a %s save', async (way) => {
  const graph = new SceneGraph()
  const texts = graph.createCollection('Texts')
  const said = graph.createVariable('said', 'STRING', texts.id, 'short')
  const spec = createSpecNode(graph, graph.getPages()[0].id)
  graph.updateNode(spec.id, { name: 'Spec' })
  const markdown = 'It says :token{name="said"}.\n'
  await renderSpecMarkdown(graph, spec.id, markdown)
  const stop = limitFollowedDrawing(graph, drawingAllowance(graph, 1000))
  const long = 'word '.repeat(5000).trim()
  graph.willChangeVariable(said.id)
  said.valuesByMode[texts.defaultModeId] = long
  const redrawn = graph.causedBy(new Set(['someone']), () => redrawSpecTokens(graph, [spec]))
  expect(await redrawn).toEqual([])
  const textOf = (of: SceneGraph) =>
    of
      .getChildren(named(of, 'Spec').id)
      .map(({ text }) => text)
      .join('')
  expect(textOf(graph)).toBe('It says short.')

  const again = await resaved(graph, way)
  stop()
  expect(textOf(again)).toBe('It says short.')
  expect(valueOf(again, 'said')).toBe(long)
  expect(await readSpecMarkdown(again, named(again, 'Spec'))).toBe(markdown)
  // Once nobody else is there, it draws all of it.
  expect(await redrawSpecTokens(again, [named(again, 'Spec')])).toHaveLength(1)
  expect(textOf(again)).toBe(`It says ${long}.`)
})
