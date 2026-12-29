import { isPlainObject } from 'es-toolkit/predicate'
import * as Y from 'yjs'

import {
  isPluginDataEntry,
  OPEN_PENCIL_PLUGIN_DATA,
  savedPluginId
} from '@open-pencil/scene-graph/plugin-data'
import { bareAddress, shaderAddresses } from '@open-pencil/scene-graph/shaders'

/** Links a person may be sent to by clicking them; every other scheme can run code or an app. */
const LINK_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'mailto', 'tel'])
const SCHEME = /^([a-z][a-z0-9+.-]*):/i

/** Whether an address a person can click is one of the harmless kinds, or names no scheme. */
function isHarmlessLink(address: string): boolean {
  const scheme = SCHEME.exec(bareAddress(address))?.[1]
  return scheme === undefined || LINK_SCHEMES.has(scheme.toLowerCase())
}

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** Whether every link in a layer's field may be shown for people to click. */
export function holdsHarmlessLinks(field: string, value: unknown): boolean {
  if (field === 'symbolLinks') {
    return listOf(value).every(
      (link) => isPlainObject(link) && typeof link.uri === 'string' && isHarmlessLink(link.uri)
    )
  }
  if (field !== 'styleRuns') return true
  return listOf(value).every((run) => {
    const link = isPlainObject(run) && isPlainObject(run.style) ? run.style.hyperlink : undefined
    if (link === undefined || link === null) return true
    return isPlainObject(link) && typeof link.value === 'string' && isHarmlessLink(link.value)
  })
}

/** The addresses the effects of a shader load pictures from. */
function shadersReach(entry: unknown): string[] {
  if (!isPlainObject(entry) || typeof entry.value !== 'string') return []
  const { key, value } = entry
  if (typeof key !== 'string') return []
  // A saved file's own records spell the name another way, and one entry may hold both.
  const isShader = [entry.pluginId, savedPluginId(entry)].some(
    (pluginId) =>
      typeof pluginId === 'string' &&
      isPluginDataEntry({ pluginId, key, value }, OPEN_PENCIL_PLUGIN_DATA.shader)
  )
  if (!isShader) return []
  const shader = OPEN_PENCIL_PLUGIN_DATA.shader.decode(value)
  return shader ? shaderAddresses(shader.preset).map((address) => `shader ${address}`) : []
}

const opened = (trigger: unknown, url: unknown) => `${String(trigger)} ${String(url)}`

/**
 * What records kept as a `.fig` file spells them reach once the document is saved and opened
 * again: the app keeps parts it does not know that way, and reads them anew from the file. As
 * there, only the event of the interaction an action belongs to says what sets it off: one the
 * action holds itself, or something around the interaction, means nothing. Actions inside a
 * conditional count for every event around them (`triggers`), as one written on the conditional
 * itself is lost with the file.
 */
function* reachedInRecords(value: unknown, triggers: readonly unknown[] = []): Iterable<string> {
  if (Array.isArray(value)) {
    for (const item of value) yield* reachedInRecords(item, triggers)
    return
  }
  if (!isPlainObject(value)) return
  const { event, connectionURL } = value
  if (connectionURL) {
    for (const trigger of triggers.length > 0 ? triggers : [undefined])
      yield opened(trigger, connectionURL)
  }
  yield* shadersReach(value)
  for (const link of [value.url, value.uri]) {
    if (typeof link === 'string' && !isHarmlessLink(link)) yield `link ${link}`
  }
  for (const [key, item] of Object.entries(value)) {
    const own = key === 'actions' && isPlainObject(event) ? [event.interactionType] : []
    yield* reachedInRecords(item, [...triggers, ...own])
  }
}

/**
 * The pages an action opens, those inside a conditional too. It looks in everything an action
 * holds rather than where an address belongs, so one put elsewhere is found as well.
 */
function* openedByAction(value: unknown, by: unknown): Iterable<string> {
  if (Array.isArray(value)) {
    for (const item of value) yield* openedByAction(item, by)
    return
  }
  if (!isPlainObject(value)) return
  if (value.type === 'URL') yield opened(by, value.url)
  for (const [key, item] of Object.entries(value)) {
    // The records of an action and a value the app does not know are saved as they are.
    if (key === 'data' || key === 'value') yield* reachedInRecords(item, [by])
    yield* openedByAction(item, by)
  }
}

/** The pages an interaction opens, each with what opens it. */
function openedPages(interaction: unknown): string[] {
  if (!isPlainObject(interaction)) return []
  const trigger = isPlainObject(interaction.trigger) ? interaction.trigger : {}
  // One the app does not know is saved under the name it gives, which can be any.
  const by = trigger.type === 'OTHER' ? trigger.kind : trigger.type
  return Array.from(openedByAction(interaction.actions, by))
}

/** The fields of a layer that can have the app reach another computer without asking. */
const REACHING_FIELDS: ReadonlySet<string> = new Set(['interactions', 'pluginData', 'source'])
export const mayReach = (field: string) =>
  REACHING_FIELDS.has(field) || field === 'instanceOverrides'

/** Everything in a layer's field that has the app reach another computer without asking. */
function reachedBy(field: string, value: unknown): string[] {
  if (field === 'interactions') return listOf(value).flatMap(openedPages)
  if (field === 'pluginData') return listOf(value).flatMap(shadersReach)
  if (field === 'source') return Array.from(reachedInRecords(value))
  return []
}

/** The field an instance's override is for, as its key in the room names it. */
export const overriddenField = (key: string) => key.slice(key.indexOf('\u001f') + 1)

export const overrideValue = (value: unknown) => (isPlainObject(value) ? value.value : undefined)

/** What documents reached before an edit took it out, which undoing that edit brings back. */
const reachedBefore = new WeakMap<Y.Doc, Set<string>>()

/**
 * Looks for what has the app open pages or load files from other computers. A guest may move and
 * copy what the document has already, never add to it: the host's app would reach any computer
 * the guest names.
 */
export function createReachCheck(ydoc: Y.Doc) {
  const layers = ydoc.getMap('nodes')
  function* reachedByLayer(layer: unknown): Iterable<string> {
    if (!(layer instanceof Y.Map)) return
    for (const field of REACHING_FIELDS) yield* reachedBy(field, layer.get(field))
    const overrides: unknown = layer.get('instanceOverrides')
    if (!(overrides instanceof Y.Map)) return
    for (const [key, value] of overrides) {
      yield* reachedBy(overriddenField(key), overrideValue(value))
    }
  }
  // Read once for each check, which judges one edit against the document before it.
  let reachedAlready: Set<string> | null = null
  const reachedNow = () => {
    if (reachedAlready) return reachedAlready
    const reached = new Set(reachedBefore.get(ydoc))
    for (const layer of layers.values()) {
      for (const address of reachedByLayer(layer)) reached.add(address)
    }
    return (reachedAlready = reached)
  }
  return {
    /** Keeps what a layer reaches allowed after it is gone, or no longer does: undo restores it. */
    remember(layerId: string): void {
      for (const address of reachedByLayer(layers.get(layerId))) {
        const known = reachedBefore.get(ydoc) ?? new Set()
        reachedBefore.set(ydoc, known.add(address))
      }
    },
    /** Whether `value` reaches nothing that the document does not reach already. */
    allows(field: string, value: unknown, now: unknown): boolean {
      const wanted = reachedBy(field, value)
      if (wanted.length === 0) return true
      const held = new Set(reachedBy(field, now))
      if (wanted.every((address) => held.has(address))) return true
      // Looking through the whole document waits until an edit names somewhere new.
      const reached = reachedNow()
      return wanted.every((address) => reached.has(address))
    }
  }
}
