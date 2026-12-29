import { compact } from 'es-toolkit/array'
import { compile } from 'tailwindcss'

import { repoPath } from '@open-pencil/test-support/paths'

/** The scope of `chrome:`, which adds nothing to how much a rule weighs. */
const CHROME_SCOPE = ':where([data-chrome], [data-chrome] *, .chrome-scope, .chrome-scope *)'

interface Rule {
  className: string
  /** The states the rule asks for, such as `:hover` and `[data-invalid]`. */
  states: string[]
  values: [name: string, value: string][]
}

async function loadStylesheet(id: string, base: string) {
  const path = id === 'tailwindcss' ? Bun.resolveSync('tailwindcss/index.css', repoPath('.')) : id
  return { path, base, content: await Bun.file(path).text() }
}

/** `.a\:b:hover[data-x]` as its class and `[':hover', '[data-x]']`; null for any other selector. */
function parseSelector(selector: string): Pick<Rule, 'className' | 'states'> | null {
  const [head] = /^\.(?:\\.|[\w-])+/.exec(selector) ?? []
  if (!head) return null
  const rest = selector.slice(head.length).replace(CHROME_SCOPE, '')
  const states: string[] = []
  let depth = 0
  for (const char of rest) {
    if (depth === 0 && (char === ':' || char === '[')) states.push('')
    if (states.length === 0) return null
    states[states.length - 1] += char
    if (char === '(' || char === '[') depth++
    if (char === ')' || char === ']') depth--
  }
  return { className: head.slice(1).replaceAll(/\\(.)/g, '$1'), states }
}

/** The utilities' rules in the order of the stylesheet, which Tailwind writes one level deep. */
function readRules(css: string): Rule[] {
  const rules: Rule[] = []
  const utilities = css.slice(css.lastIndexOf('@layer utilities {')).split(/^\}/m)[0] ?? ''
  for (const [, selector = '', body = ''] of utilities.matchAll(
    /^\s*(\.[^{}]+?) \{\n((?:[^{}]|\{[^{}]*\})*)\}/gm
  )) {
    const parsed = parseSelector(selector)
    if (!parsed) continue
    const values = [...body.matchAll(/([\w-]+): ([^;{}]+);/g)].map(
      ([, name = '', value = '']): [string, string] => [name, value]
    )
    rules.push({ ...parsed, values })
  }
  return rules
}

/** A pseudo-class or attribute the element has; `:has(...)` holds when something in it matches. */
function holds(state: string, element: readonly string[]) {
  if (!state.startsWith(':has(')) return element.includes(state)
  return element.some((each) => each.startsWith('has ') && state.includes(each.slice(4)))
}

/**
 * What an element with these classes gets inside chrome, once every rule for its states had its
 * say: a rule for more states wins, and the later one of two equals. `states` are as the
 * stylesheet writes them, such as `:hover`; `has input:focus-visible` is said of what it holds.
 */
export async function chromeStyle(
  classes: string,
  states: readonly string[] = []
): Promise<Record<string, string>> {
  const names = compact(classes.split(/\s+/))
  const tokens = repoPath('packages/theme/src/tokens.css').replaceAll('\\', '/')
  const compiler = await compile(`@import 'tailwindcss';\n@import '${tokens}';`, {
    base: repoPath('.'),
    loadStylesheet
  })
  const own = readRules(compiler.build(names)).filter(
    (rule) => names.includes(rule.className) && rule.states.every((state) => holds(state, states))
  )
  const style: Record<string, string> = {}
  for (const { values } of own.toSorted((a, b) => a.states.length - b.states.length))
    for (const [name, value] of values) style[name] = value
  return style
}
