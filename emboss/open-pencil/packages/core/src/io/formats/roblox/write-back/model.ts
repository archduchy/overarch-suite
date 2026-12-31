import type { RobloxObjectMark } from '@open-pencil/scene-graph/plugin-data'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import { item, type RobloxItem, type RobloxProperties } from '#core/io/formats/roblox/file/values'
import { itemXML, propertyXML } from '#core/io/formats/roblox/file/xml'
import type { MarkupElement } from '#core/io/formats/roblox/read/markup'
import { robloxMarkup } from '#core/io/formats/roblox/read/xml'

import type { ObjectChange, ScreenChanges } from './changes'
import type { ModifierChange } from './look'

type Path = RobloxObjectMark['path']

/** What an older file says a property with, which the new one takes the place of. */
const REPLACES: Readonly<Record<string, string>> = {
  FontFace: 'Font',
  TextSize: 'FontSize',
  TopLeftRadius: 'CornerRadius'
}

interface Edit {
  start: number
  end: number
  text: string
}

const itemsIn = (holder: MarkupElement) => holder.children.filter(({ name }) => name === 'Item')
const propertiesIn = (object: MarkupElement) =>
  object.children.find(({ name }) => name === 'Properties')
const propertyOf = (object: MarkupElement, property: string) =>
  propertiesIn(object)?.children.find(({ attributes }) => attributes.name === property)
const classOf = (object: MarkupElement) => object.attributes.class ?? ''
const nameOf = (object: MarkupElement) => propertyOf(object, 'Name')?.text ?? classOf(object)

function stepInto(holder: MarkupElement, { name, nth }: Path[number]): MarkupElement | undefined {
  return itemsIn(holder).filter((child) => nameOf(child) === name)[nth - 1]
}

function follow(holder: MarkupElement, path: Path): MarkupElement | undefined {
  let at: MarkupElement | undefined = holder
  for (const step of path) at = at && stepInto(at, step)
  return at
}

function* itemsUnder(holder: MarkupElement): Generator<MarkupElement> {
  const waiting = [...itemsIn(holder)]
  for (let object = waiting.pop(); object; object = waiting.pop()) {
    yield object
    for (const inside of itemsIn(object)) waiting.push(inside)
  }
}

/**
 * The object a change is for: by its place, else by its id where nothing about it differs. `unsure`
 * where the two lead to different objects, as after one of the same name was put before it.
 */
function objectFor(
  screen: MarkupElement | undefined,
  objects: ReadonlyMap<string, MarkupElement>,
  { path, className, referent }: Pick<ObjectChange, 'path' | 'className' | 'referent'>
): MarkupElement | 'unsure' | undefined {
  const name = path.at(-1)?.name
  const placed = screen && follow(screen, path)
  const known = referent ? objects.get(referent) : undefined
  const isKnown = known && classOf(known) === className && nameOf(known) === name
  if (!placed || classOf(placed) !== className) return isKnown ? known : undefined
  return isKnown && known !== placed ? 'unsure' : placed
}

const isOff = (object: MarkupElement) => propertyOf(object, 'Enabled')?.text.trim() === 'false'

/** The object that already holds a part of the look, one that is switched on before others. */
function modifierIn(
  object: MarkupElement,
  { className, round }: ModifierChange
): MarkupElement | undefined {
  const wanted = itemsIn(object).filter((child) => {
    if (classOf(child) !== className) return false
    if (!round || !classOf(object).startsWith('Text')) return true
    const mode = Number(propertyOf(child, 'ApplyStrokeMode')?.text ?? 0)
    return (mode === ROBLOX_ENUMS.ApplyStrokeMode.Border) === (round === 'box')
  })
  return wanted.find((child) => !isOff(child)) ?? wanted[0]
}

/** A modifier that is not there yet, with those under it; null where none is needed. */
function newModifier({ className, create, modifiers }: ModifierChange): RobloxItem | null {
  if (!create) return null
  const inside = modifiers.map(newModifier).filter((each) => each !== null)
  return { ...item(className, create), children: inside }
}

class ModelPatch {
  readonly #edits: Edit[] = []
  readonly #source: string
  readonly #newLine: string
  readonly #known: ReadonlySet<string>
  #made = 0

  constructor(source: string, known: ReadonlySet<string>) {
    this.#source = source
    this.#newLine = source.includes('\r\n') ? '\r\n' : '\n'
    this.#known = known
  }

  get text(): string {
    const parts: string[] = []
    let at = 0
    for (const { start, end, text } of this.#edits.toSorted((a, b) => a.start - b.start)) {
      parts.push(this.#source.slice(at, start), text)
      at = end
    }
    return parts.join('') + this.#source.slice(at)
  }

  apply(object: MarkupElement, set: RobloxProperties, modifiers: readonly ModifierChange[]): void {
    this.#set(object, set)
    const added: string[] = []
    const indent = this.#indentOf(object)
    for (const change of modifiers) {
      const there = modifierIn(object, change)
      if (there) this.apply(there, change.set, change.modifiers)
      else {
        const made = newModifier(change)
        if (made) added.push(itemXML(made, `${indent}\t`, () => this.#referent()))
      }
    }
    if (added.length > 0) this.#insert(object, added, indent)
  }

  #set(object: MarkupElement, set: RobloxProperties): void {
    const added: string[] = []
    const holder = propertiesIn(object)
    for (const [name, value] of Object.entries(set)) {
      const text = propertyXML(name, value)
      const there = propertyOf(object, name)
      const old = Object.hasOwn(REPLACES, name) ? propertyOf(object, REPLACES[name]) : undefined
      if (there) this.#edits.push({ start: there.start, end: there.end, text })
      if (old) this.#edits.push({ start: old.start, end: old.end, text: there ? '' : text })
      if (!there && !old) added.push(text)
    }
    if (added.length === 0) return
    const indent = this.#indentOf(object)
    if (holder)
      this.#insert(
        holder,
        added.map((line) => `${indent}\t\t${line}`),
        `${indent}\t`
      )
    else {
      const lines = added.map((line) => `${indent}\t\t${line}`)
      this.#insert(
        object,
        [`${indent}\t<Properties>`, ...lines, `${indent}\t</Properties>`],
        indent
      )
    }
  }

  /** Puts lines behind what an element holds, before its closing tag, which stands at `indent`. */
  #insert(element: MarkupElement, lines: readonly string[], indent: string): void {
    const inside = lines
      .map((line) => this.#newLine + line.replaceAll('\n', this.#newLine))
      .join('')
    const { start, end, name } = element
    if (this.#source.startsWith('/>', end - 2)) {
      const opening = this.#source.slice(start, end - 2).trimEnd()
      const text = `${opening}>${inside}${this.#newLine}${indent}</${name}>`
      this.#edits.push({ start, end, text })
      return
    }
    const last = element.children.at(-1)
    const at = last?.end ?? element.innerStart
    this.#edits.push({ start: at, end: at, text: inside })
  }

  #indentOf({ start }: MarkupElement): string {
    const line = this.#source.slice(this.#source.lastIndexOf('\n', start - 1) + 1, start)
    return /^\s*$/.test(line) ? line : ''
  }

  #referent(): string {
    let referent = `RBXEMBOSS${this.#made++}`
    while (this.#known.has(referent)) referent = `RBXEMBOSS${this.#made++}`
    return referent
  }
}

export interface PatchedModel {
  text: string
  /** How many objects changed. */
  objects: number
  notWritten: string[]
}

/** The file a screen was read from with only the changed look in it, every other sign as it was. */
export function patchedModel(
  source: string,
  { screen, changes, notWritten }: ScreenChanges
): PatchedModel {
  const root = robloxMarkup(source)
  // The reader skips a mark at the very start, which moves every place in the text by one.
  const mark = source.startsWith('\uFEFF') ? '\uFEFF' : ''
  const objects = new Map(
    [...itemsUnder(root)].map((each) => [each.attributes.referent ?? '', each])
  )
  const place = follow(root, screen.path)
  const holder =
    place &&
    (screen.className === 'Folder' || classOf(place) === screen.className || place === root)
      ? place
      : undefined
  const patch = new ModelPatch(source.slice(mark.length), new Set(objects.keys()))
  const missing: string[] = []
  const unsure: string[] = []
  let count = 0
  for (const change of changes) {
    const object = objectFor(holder, objects, change)
    if (object && object !== 'unsure') {
      patch.apply(object, change.set, change.modifiers)
      count++
    } else (object ? unsure : missing).push(change.path.map(({ name }) => name).join('/'))
  }
  if (missing.length > 0 && unsure.length === 0 && count === 0)
    throw new Error(
      'None of the changed objects is in this file. Give the file the screen was read from, or its newer copy.'
    )
  return {
    text: mark + patch.text,
    objects: count,
    notWritten: [
      ...notWritten,
      ...(missing.length > 0
        ? [`These objects are not in the file any more: ${missing.join(', ')}`]
        : []),
      ...(unsure.length > 0
        ? [
            `Another object of the same name may stand in the place of these, so they are as they were: ${unsure.join(', ')}`
          ]
        : [])
    ]
  }
}
