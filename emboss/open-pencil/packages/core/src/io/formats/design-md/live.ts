import { parseFrontmatter } from 'comark'
import { renderFrontmatter } from 'comark/render'
import { isEqual, pick, toMerged } from 'es-toolkit'
import { isPlainObject } from 'es-toolkit/predicate'

import type { SceneGraph, SceneNode, Variable, VariableCollection } from '@open-pencil/scene-graph'
import {
  isDesignSystemSpec,
  joinSpecBlocks,
  MAX_SPEC_SOURCE_LENGTH,
  specBlockLayers
} from '@open-pencil/scene-graph/specs'

import { tokenTree } from '#core/io/formats/design-tokens/paths'
import {
  planTokenImport,
  type CollectionImportChoice,
  type TokenImportOptions,
  type TokenImportPlan
} from '#core/io/formats/design-tokens/plan'
import {
  readDesignTokens,
  type DesignTokenBundle,
  type ReadCollection,
  type ReadToken
} from '#core/io/formats/design-tokens/read'
import { OPENPENCIL_EXTENSION } from '#core/io/formats/design-tokens/types'
import { parseSpecBlocks } from '#core/specs/parse'

import { readDesignMarkdown } from './read'
import { DESIGN_MD_MODE, DESIGN_MD_SECTIONS } from './sections'
import {
  designFrontmatter,
  designMarkdownTokens,
  fillEmpty,
  holdsTokens,
  withBlockKeys
} from './write'

/**
 * A spec marked as a DESIGN.md keeps its front matter, its first block, and the document's
 * variables and text styles in step: the document's tokens are written into the front matter as
 * they change, and tokens typed into it are imported into them. These read and write that block,
 * the front matter fences included, as a spec records it.
 */

/** What a front matter's values may come to beside the characters it is written with. */
const MOST_REPEATED = 100_000

/**
 * About how many characters a value is written with, counted no further than past `most`: values in
 * it that are one and the same count each time, as they are written each time.
 */
function charactersIn(value: unknown, most: number): number {
  let characters = 0
  const waiting = [value]
  while (waiting.length > 0 && characters + waiting.length <= most) {
    const at = waiting.pop()
    characters += typeof at === 'string' ? at.length + 1 : 1
    if (typeof at !== 'object' || at === null) continue
    const inside: unknown[] = Object.values(at)
    for (const one of inside) waiting.push(one)
  }
  return characters + waiting.length
}

/**
 * Whether a front matter's values are about as many as its characters can write. YAML names a value
 * once and repeats it by that name, itself in one that is repeated, so a few lines can stand for
 * more than any device could go through.
 */
function isReadable(data: unknown, length: number): boolean {
  const most = MOST_REPEATED + 4 * length
  return charactersIn(data, most) <= most
}

/** The data of a front matter block, or null for a block that is not one or does not read. */
function frontmatterData(source: string): Record<string, unknown> | null {
  if (!source.startsWith('---')) return null
  try {
    const { data, frontmatterText } = parseFrontmatter(`${source}\n`)
    if (!frontmatterText || !isPlainObject(data)) return null
    return isReadable(data, source.length) ? data : null
  } catch {
    return null
  }
}

/**
 * The front matter block with the document's tokens now in place of those it holds, or null when
 * it already holds them or is no front matter. Its other keys stay, and so do the entries the
 * document cannot hold, such as an easing that is no cubic Bézier; a block whose tokens already
 * match keeps the YAML as it was written.
 */
export async function designFrontmatterSource(
  graph: SceneGraph,
  source: string
): Promise<string | null> {
  return (await designFrontmatterUpdate(graph, source))?.source ?? null
}

/** A front matter block as the document would have it. */
export interface FrontmatterUpdate {
  /** The block written anew; null where it is in step. */
  source: string | null
  /** The front matter with the document's tokens, without what is only typed into it. */
  baseline: string
  /** Whether something was typed that the document does not have. */
  isTyped: boolean
}

/**
 * The same for a block somebody has typed into since it was `baseline`. What they typed stays,
 * unless the document's own token has changed meanwhile.
 */
export async function designFrontmatterUpdate(
  graph: SceneGraph,
  source: string,
  baseline?: string
): Promise<FrontmatterUpdate | null> {
  const data = frontmatterData(source)
  if (!data) return null
  const written = designMarkdownTokens(graph)
  const unheld = tokenTree(await unheldEntries(graph, source, data, written))
  // The document's tokens win; an unheld entry only fills a place they leave empty.
  const held = fillEmpty(designFrontmatter(written.sections, data), unheld)
  const before = baseline === undefined ? null : frontmatterData(baseline)
  const typed = before
    ? changedEntries(before, data).filter(
        ({ path, token }) => isUnfinished(token) || !isEqual(token, valueAt(held, path))
      )
    : []
  const kept = typed.filter(({ path }) => isEqual(valueAt(held, path), valueAt(before, path)))
  const next = kept.length > 0 ? toMerged(held, tokenTree(kept)) : held
  const write = (frontmatter: Record<string, unknown>) =>
    `---\n${renderFrontmatter(frontmatter)}\n---`
  // One longer than a spec keeps is not written at all.
  const isWritten =
    !isEqual(next, { ...data, version: next.version }) &&
    charactersIn(next, MAX_SPEC_SOURCE_LENGTH) <= MAX_SPEC_SOURCE_LENGTH
  return {
    source: isWritten ? write(next) : null,
    baseline: isWritten ? write(held) : source,
    isTyped: typed.length > 0
  }
}

/** An entry with a name and no value yet: whoever typed it is about to go on. */
const isUnfinished = (token: unknown) => token === '' || token === null

/** The innermost entries of `data` that `before` has otherwise, or not at all. */
function changedEntries(
  before: Record<string, unknown>,
  data: Record<string, unknown>,
  path: readonly string[] = []
): Array<{ path: readonly string[]; token: unknown }> {
  return Object.entries(data).flatMap(([key, value]) => {
    const old = before[key]
    if (isEqual(value, old)) return []
    const at = [...path, key]
    return isPlainObject(value) && Object.keys(value).length > 0
      ? changedEntries(isPlainObject(old) ? old : {}, value, at)
      : [{ path: at, token: value }]
  })
}

/**
 * A token as the variable it was written from names it, carrying that variable's own fields, its
 * scopes, unit, code syntax, and publishing, which a DESIGN.md does not write and an import would
 * otherwise reset.
 */
function asVariable(token: ReadToken, variable: Variable): ReadToken {
  const own = isPlainObject(token.extensions[OPENPENCIL_EXTENSION])
    ? token.extensions[OPENPENCIL_EXTENSION]
    : {}
  const fields: Record<string, unknown> = {
    ...own,
    scopes: variable.scopes,
    hiddenFromPublishing: variable.hiddenFromPublishing
  }
  if (variable.unit) fields.unit = variable.unit
  if (variable.codeSyntax) fields.codeSyntax = variable.codeSyntax
  return {
    ...token,
    name: variable.name,
    extensions: { ...token.extensions, [OPENPENCIL_EXTENSION]: fields }
  }
}

/** The collection's default mode's name, which a DESIGN.md's one mode updates. */
function defaultModeName(collection: VariableCollection): string {
  const mode = collection.modes.find((entry) => entry.modeId === collection.defaultModeId)
  return mode?.name ?? DESIGN_MD_MODE
}

/** What a value of the front matter holds at a token's path, such as `typography.h1`. */
function valueAt(data: unknown, path: readonly string[]): unknown {
  let value = data
  for (const segment of path) {
    if (!isPlainObject(value) || !Object.hasOwn(value, segment)) return undefined
    value = value[segment]
  }
  return value
}

/** A collection of the import and where it goes: an existing collection by its ID, or a new one. */
interface Destination {
  collection: ReadCollection
  choice: CollectionImportChoice
}

/**
 * The tokens of a DESIGN.md front matter as the document holds them, and where each goes: each
 * one written from a variable goes back to that variable, in its collection, named by its ID so
 * two collections of one name stay apart, in its default mode; new tokens go to the collection
 * named after the design system. Only tokens at the paths `included` accepts go.
 */
function tokensAsDocument(
  graph: SceneGraph,
  bundle: DesignTokenBundle,
  written: ReturnType<typeof designMarkdownTokens>,
  included: (path: readonly string[]) => boolean,
  newCollection: string
): { bundle: DesignTokenBundle; options: TokenImportOptions } {
  const destinations = new Map<string, Destination>()
  const into = (key: string, name: string, existing: VariableCollection | undefined) => {
    const found = destinations.get(key)
    if (found) return found.collection
    const modeName = existing ? defaultModeName(existing) : DESIGN_MD_MODE
    const collection: ReadCollection = {
      name,
      modes: [{ name: modeName, tokens: [], isDefault: true, condition: undefined }],
      modeAttribute: undefined
    }
    const choice: CollectionImportChoice = existing
      ? {
          target: { kind: 'existing', collectionId: existing.id },
          modes: [{ kind: 'existing', modeId: existing.defaultModeId }]
        }
      : { target: { kind: 'new', name }, modes: [{ kind: 'new', name: modeName }] }
    destinations.set(key, { collection, choice })
    return collection
  }
  const named = graph.getLiveCollections().find((entry) => entry.name === newCollection)
  for (const token of bundle.collections.flatMap(
    (collection) => collection.modes[0]?.tokens ?? []
  )) {
    if (!included(token.path)) continue
    const source = written.sources.get(token.path.join('.'))
    const variable = source?.kind === 'variable' ? graph.variables.get(source.id) : undefined
    const collection = variable && graph.variableCollections.get(variable.collectionId)
    if (variable && collection) {
      into(collection.id, collection.name, collection).modes[0].tokens.push(
        asVariable(token, variable)
      )
      continue
    }
    into(named?.id ?? '', newCollection, named).modes[0].tokens.push(token)
  }
  const composites = bundle.composites.flatMap((token) => {
    if (!included(token.path)) return []
    const source = written.sources.get(token.path.join('.'))
    const style = source?.kind === 'style' ? graph.getNode(source.nodeId) : undefined
    return [style ? { ...token, name: style.name } : token]
  })
  const kept = [...destinations.values()]
  return {
    bundle: {
      collections: kept.map((entry) => entry.collection),
      composites,
      issues: bundle.issues
    },
    options: {
      collections: kept.map((entry) => entry.choice),
      addMissing: true,
      styles: true,
      // A token left out because it did not change still names its variable for an alias to it.
      references: new Map(
        [...written.sources].flatMap(([path, source]) =>
          source.kind === 'variable' ? [[path, source.id] as const] : []
        )
      )
    }
  }
}

/**
 * The front matter's token entries the document cannot hold, with their values: those its reader
 * leaves out, and those an import skips, such as an easing that is no cubic Bézier or an alias to
 * no token. Writing the document's tokens keeps them, as they were never imported.
 */
async function unheldEntries(
  graph: SceneGraph,
  source: string,
  data: Record<string, unknown>,
  written: ReturnType<typeof designMarkdownTokens>
): Promise<Array<{ path: readonly string[]; token: unknown }>> {
  const { name, tokens, issues } = await readDesignMarkdown(source)
  if (!tokens) return []
  const unread = issues.flatMap((issue) =>
    issue.kind === 'unread-key' && issue.key.includes('.') ? [issue.key.split('.')] : []
  )
  const { bundle, options } = tokensAsDocument(
    graph,
    readDesignTokens([], [tokens]),
    written,
    () => true,
    name ?? 'Design'
  )
  const key = (collection: string | undefined, token: string) => `${collection ?? ''}\0${token}`
  const paths = new Map<string, readonly string[]>()
  for (const collection of bundle.collections)
    for (const token of collection.modes[0]?.tokens ?? [])
      paths.set(key(collection.name, token.name), token.path)
  for (const token of bundle.composites) paths.set(key(undefined, token.name), token.path)
  const skipped = planTokenImport(graph, bundle, options).skipped.flatMap((skip) => {
    const path = paths.get(key(skip.collection, skip.name))
    return path ? [path] : []
  })
  return [...unread, ...skipped].flatMap((path) => {
    const token = valueAt(data, path)
    return token === undefined ? [] : [{ path, token }]
  })
}

/**
 * What importing a DESIGN.md front matter block would change in the document: null when it
 * changes nothing, or it is no front matter. Only the tokens it changed go: those whose values
 * differ from what the document writes, so a formula or a style's exact fields stay where the
 * written value only shows them, and from `baseline`, the block before it was edited, so a token
 * the edit left alone never brings back a value the document has changed meanwhile. Nothing is
 * deleted: a token taken out of the front matter leaves its variable be.
 */
export async function designFrontmatterImport(
  graph: SceneGraph,
  source: string,
  baseline?: string
): Promise<TokenImportPlan | null> {
  const data = frontmatterData(source)
  if (!data) return null
  const written = designMarkdownTokens(graph)
  if (isEqual(pick(data, [...DESIGN_MD_SECTIONS]), written.sections)) return null
  const { name, tokens } = await readDesignMarkdown(source)
  if (!tokens) return null
  const before = baseline === undefined ? null : frontmatterData(baseline)
  const changed = (path: readonly string[]) => {
    const value = valueAt(data, path)
    if (isEqual(value, valueAt(written.sections, path))) return false
    return !before || !isEqual(value, valueAt(before, path))
  }
  const { bundle, options } = tokensAsDocument(
    graph,
    readDesignTokens([], [tokens]),
    written,
    changed,
    name ?? 'Design'
  )
  if (bundle.collections.length === 0 && bundle.composites.length === 0) return null
  return planTokenImport(graph, bundle, options)
}

/** A DESIGN.md spec's front matter block: its first block, when the spec is one and that is front matter. */
export function specDesignFrontmatter(
  graph: SceneGraph,
  spec: SceneNode
): { layer: SceneNode; source: string } | null {
  if (!isDesignSystemSpec(spec)) return null
  const first = specBlockLayers(graph, spec).at(0)
  if (first?.block.kind !== 'raw' || !frontmatterData(first.block.source)) return null
  return { layer: first.layer, source: first.block.source }
}

/** A new DESIGN.md front matter block holding the document's tokens, for a spec named `name`. */
export function newDesignFrontmatter(graph: SceneGraph, name: string): string {
  const frontmatter = designFrontmatter(designMarkdownTokens(graph).sections, { name })
  return `---\n${renderFrontmatter(frontmatter)}\n---`
}

/**
 * Markdown as a DESIGN.md spec keeps it, all its tokens in its front matter: the body's `yaml`
 * blocks that hold tokens move into it, with their other keys, such as `components`, as export
 * writes them, and Markdown with no front matter gets one of the document's tokens, its design
 * system named `name`. Markdown with front matter and no such block is kept as written. Front
 * matter is the first block when that reads as front matter, not a rule that opens with `---`.
 */
export async function designSpecMarkdown(
  graph: SceneGraph,
  markdown: string,
  name: string
): Promise<string> {
  const blocks = await parseSpecBlocks(markdown)
  const first = blocks.at(0)
  const given = first?.kind === 'raw' ? frontmatterData(first.source) : null
  const tokenBlocks = blocks.filter(holdsTokens)
  if (given && tokenBlocks.length === 0) return markdown
  const front =
    given || tokenBlocks.length > 0
      ? `---\n${renderFrontmatter(withBlockKeys(given ?? {}, blocks))}\n---`
      : newDesignFrontmatter(graph, name)
  const rest = blocks.filter((block, index) => !holdsTokens(block) && !(given && index === 0))
  return joinSpecBlocks([{ source: front }, ...rest])
}
