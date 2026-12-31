/** An element of a Roblox XML file, with where it stands, so a change leaves the rest untouched. */
export interface MarkupElement {
  name: string
  attributes: Readonly<Record<string, string>>
  children: MarkupElement[]
  /** Its own text, entities and CDATA sections read. */
  text: string
  start: number
  /** Where its content starts and ends; the same place for an element without any. */
  innerStart: number
  innerEnd: number
  end: number
}

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'"
}
const LAST_CODE_POINT = 0x10ffff

function entity(whole: string, body: string): string {
  const named = NAMED[body]
  if (named !== undefined) return named
  const numeric = /^#(?:x([\da-f]+)|(\d+))$/i.exec(body)
  if (!numeric) throw new Error(`The file has an entity Roblox does not write: ${whole}`)
  const code = numeric[1] ? Number.parseInt(numeric[1], 16) : Number.parseInt(numeric[2], 10)
  if (code > LAST_CODE_POINT) throw new Error(`The file has a character that is none: ${whole}`)
  return String.fromCodePoint(code)
}

const unescaped = (text: string) =>
  text.includes('&') ? text.replace(/&([^;&\s]{1,12});/g, entity) : text

const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
const OPENING = /^<([\w:.-]+)/

function attributesOf(tag: string): Record<string, string> {
  const attributes: Record<string, string> = {}
  for (const [, name, double, single] of tag.matchAll(ATTRIBUTE))
    attributes[name] = unescaped(double ?? single ?? '')
  return attributes
}

/** Where the tag that starts at `at` ends, past any `>` in its attributes. */
function tagEnd(source: string, at: number): number {
  let quote = ''
  for (let index = at; index < source.length; index++) {
    const sign = source[index]
    if (quote) {
      if (sign === quote) quote = ''
    } else if (sign === '"' || sign === "'") quote = sign
    else if (sign === '>') return index + 1
  }
  throw new Error('The file ends in the middle of a tag')
}

function sectionEnd(source: string, at: number, closing: string): number {
  const end = source.indexOf(closing, at)
  if (end === -1) throw new Error(`The file ends before "${closing}"`)
  return end
}

/** The outermost element of an XML text; a document type, which could define entities, is refused. */
export function readMarkup(source: string): MarkupElement {
  const top: MarkupElement = {
    name: '',
    attributes: {},
    children: [],
    text: '',
    start: 0,
    innerStart: 0,
    innerEnd: source.length,
    end: source.length
  }
  const open = [top]
  let at = 0
  while (at < source.length) {
    const holder = open[open.length - 1]
    const next = source.indexOf('<', at)
    const textEnd = next === -1 ? source.length : next
    if (textEnd > at) holder.text += unescaped(source.slice(at, textEnd))
    if (next === -1) break
    if (source.startsWith('<![CDATA[', next)) {
      const end = sectionEnd(source, next, ']]>')
      holder.text += source.slice(next + 9, end)
      at = end + 3
    } else if (source.startsWith('<!--', next)) {
      at = sectionEnd(source, next, '-->') + 3
    } else if (source.startsWith('<?', next)) {
      at = sectionEnd(source, next, '?>') + 2
    } else if (source.startsWith('<!', next)) {
      throw new Error('The file has a document type, which Roblox files have none of')
    } else if (source.startsWith('</', next)) {
      const end = tagEnd(source, next)
      const name = source.slice(next + 2, end - 1).trim()
      if (open.length === 1 || holder.name !== name)
        throw new Error(`The file closes <${name}> where <${holder.name}> is open`)
      holder.innerEnd = next
      holder.end = end
      open.pop()
      at = end
    } else {
      const end = tagEnd(source, next)
      const tag = source.slice(next, end)
      const name = OPENING.exec(tag)?.[1]
      if (!name) throw new Error('The file has a tag without a name')
      const element: MarkupElement = {
        name,
        attributes: attributesOf(tag.slice(name.length + 1)),
        children: [],
        text: '',
        start: next,
        innerStart: end,
        innerEnd: end,
        end
      }
      holder.children.push(element)
      if (!tag.endsWith('/>')) open.push(element)
      at = end
    }
  }
  if (open.length > 1) throw new Error(`The file ends before </${open[open.length - 1].name}>`)
  const [root] = top.children
  if (top.children.length !== 1) throw new Error('The file has no single outermost element')
  return root
}
