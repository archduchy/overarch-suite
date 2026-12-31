import type { ColorProfile, Variable, VariableFormulaNode } from '@open-pencil/scene-graph'
import { foldFormula } from '@open-pencil/scene-graph/variables'

import { cssColor } from '../export/css'
import { variableUnit } from './values'

interface ColorFormulaContext {
  variables: ReadonlyMap<string, Variable>
  names: ReadonlyMap<string, string>
  profile: ColorProfile
}

/** A part of a formula in CSS, or what is wrong with it. */
type Term = { kind: 'color' | 'number'; css: string } | { kind: 'issue'; text: string }

const issue = (text: string): Term => ({ kind: 'issue', text })

function reference(id: string, { variables, names }: ColorFormulaContext): Term {
  const target = variables.get(id)
  const name = names.get(id)
  if (!target || !name) return issue('refers to a variable that does not exist')
  if (target.type === 'COLOR') return { kind: 'color', css: `var(--${name})` }
  if (target.type === 'FLOAT' && variableUnit(target) === 'none')
    return { kind: 'number', css: `var(--${name})` }
  return issue('shades a color by something that is not a plain number')
}

const scaled = (channel: string, by: string) => `calc(${channel} * ${by})`

/** `color` with changed channels, as CSS's relative colors write it. */
function shaded(operator: string, color: string, percent: string): string | undefined {
  const share = `(${percent} / 100)`
  const [less, more] = [`(1 - ${share})`, `(1 + ${share})`]
  if (operator === 'darken')
    return `oklab(from ${color} ${scaled('l', less)} ${scaled('a', less)} ${scaled('b', less)})`
  if (operator === 'lighten')
    return `oklab(from ${color} calc(l + (1 - l) * ${share}) ${scaled('a', less)} ${scaled('b', less)})`
  if (operator === 'saturate')
    return `oklab(from ${color} l ${scaled('a', more)} ${scaled('b', more)})`
  if (operator === 'fade') return `oklab(from ${color} l a b / ${scaled('alpha', less)})`
  return undefined
}

/** A formula that shades colors, as CSS that shades them where the page is shown. */
export function colorFormulaToCSS(
  node: VariableFormulaNode,
  context: ColorFormulaContext
): string | { issue: string } {
  const result = foldFormula<Term>(node, {
    literal: (value) => {
      if (typeof value === 'number') return { kind: 'number', css: String(value) }
      if (typeof value === 'object') return { kind: 'color', css: cssColor(value, context.profile) }
      return issue('uses text or true/false, which CSS colors have no form for')
    },
    reference: (id) => reference(id, context),
    operation: ({ operator }, operands) => {
      const wrong = operands.find(({ kind }) => kind === 'issue')
      if (wrong) return wrong
      const css = operands.map((term) => (term.kind === 'issue' ? '' : term.css))
      if (operator === 'mix')
        return {
          kind: 'color',
          css: `color-mix(in oklab, ${css[0]}, ${css[1]} calc(${css[2]} * 1%))`
        }
      const written = shaded(operator, css[0], css[1])
      return written
        ? { kind: 'color', css: written }
        : issue('uses logic that CSS has no form for')
    }
  })
  return result.kind === 'issue' ? { issue: result.text } : result.css
}
