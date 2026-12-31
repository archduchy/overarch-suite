import { expect, test } from 'bun:test'

import { tokenStylesheet } from '@open-pencil/dom-css/export'
import { SceneGraph } from '@open-pencil/scene-graph'
import { parseColor } from '@open-pencil/scene-graph/color'
import { parseVariableFormula } from '@open-pencil/scene-graph/variables'

test('formulas that shade a color become relative colors and color-mix() over var()', async () => {
  const graph = new SceneGraph()
  const { id, defaultModeId } = graph.createCollection('Piece')
  graph.createVariable('piece', 'COLOR', id, parseColor('#C0392B'))
  const set = (name: string, source: string) => {
    const variable = graph.createVariable(name, 'COLOR', id, parseColor('#000000'))
    const { value } = parseVariableFormula(graph, variable.id, defaultModeId, source)
    variable.valuesByMode[defaultModeId] = value
  }
  set('dark', 'darken({piece}, 40)')
  set('faint', 'fade({piece}, 25)')
  set('mixed', 'mix({piece}, #FFFFFF, 30)')
  set('chosen', 'if(true, {piece}, #FFFFFF)')
  const { css, issues } = await tokenStylesheet(graph, { format: 'css' })
  expect(css).toContain(
    '--color-dark: oklab(from var(--color-piece) calc(l * (1 - (40 / 100))) calc(a * (1 - (40 / 100))) calc(b * (1 - (40 / 100))));'
  )
  expect(css).toContain(
    '--color-faint: oklab(from var(--color-piece) l a b / calc(alpha * (1 - (25 / 100))));'
  )
  expect(css).toMatch(
    /--color-mixed: color-mix\(in oklab, var\(--color-piece\), [^;]+ calc\(30 \* 1%\)\);/
  )
  expect(css).not.toContain('--color-chosen')
  expect(issues.map(({ message }) => message)).toEqual([
    'chosen uses text or true/false, which CSS colors have no form for'
  ])
})
