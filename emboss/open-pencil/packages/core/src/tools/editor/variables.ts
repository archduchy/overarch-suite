import { pickBy } from 'es-toolkit/object'
import * as v from 'valibot'

import {
  CODE_SYNTAX_PLATFORMS,
  isLibraryCollection,
  isLibraryVariable,
  isModeAttributeName,
  TOKEN_UNITS,
  VARIABLE_SCOPES,
  type Variable,
  type VariableCollection
} from '@open-pencil/scene-graph'

import type { Editor } from '#core/editor/create'
import { collectionInputSchema } from '#core/tools/schema'
import { liveCollectionNamed, liveVariableNamed, modeNamed } from '#core/tools/variables/lookup'

import { defineEditorTool } from './define'
import { needed } from './layers'
import { nameSchema } from './schema'

function collectionOf(editor: Editor, ref: string): VariableCollection {
  const collection = liveCollectionNamed(editor.graph, ref)
  if (isLibraryCollection(collection))
    throw new Error(`${collection.name} comes from a library; change it in the library’s own file`)
  return collection
}

function variableOf(editor: Editor, ref: string): Variable {
  const variable = liveVariableNamed(editor.graph, ref)
  if (isLibraryVariable(variable))
    throw new Error(`${variable.name} comes from a library; change it in the library’s own file`)
  return variable
}

const nullableTextSchema = v.optional(v.nullable(v.string()))

export const editVariable = defineEditorTool({
  name: 'edit_variable',
  description:
    'Change what a variable is called and means rather than its value, which set_variable sets: ' +
    'its name ("/" makes groups), description, where it is offered (scopes), its name in code ' +
    'per platform, its CSS unit, whether it is hidden when publishing, and its place in its ' +
    'collection; or duplicate it.',
  input: v.strictObject({
    id: v.pipe(v.string(), v.description('Variable ID or name')),
    duplicate: v.optional(
      v.pipe(v.boolean(), v.description('true makes a copy and changes that instead'))
    ),
    name: v.optional(nameSchema),
    description: v.optional(v.string()),
    scopes: v.optional(v.array(v.picklist(VARIABLE_SCOPES))),
    code_syntax: v.optional(
      v.pipe(
        v.strictObject({
          WEB: nullableTextSchema,
          ANDROID: nullableTextSchema,
          iOS: nullableTextSchema
        } satisfies Record<(typeof CODE_SYNTAX_PLATFORMS)[number], typeof nullableTextSchema>),
        v.description('Name in code per platform; null removes one')
      )
    ),
    unit: v.optional(v.picklist(TOKEN_UNITS)),
    hidden_from_publishing: v.optional(v.boolean()),
    index: v.optional(
      v.pipe(v.number(), v.integer(), v.minValue(0), v.description('Place in its collection'))
    )
  }),
  run(editor, args) {
    const source = variableOf(editor, args.id)
    let { id } = source
    if (args.duplicate) {
      const copy = editor.duplicateVariable(id, args.name ?? `${source.name} copy`)
      if (!copy) throw new Error(`${source.name} could not be duplicated`)
      id = copy
    } else if (args.name !== undefined && args.name !== source.name) {
      editor.renameVariable(id, args.name)
    }
    const { description, scopes, unit, hidden_from_publishing: hiddenFromPublishing } = args
    const given = pickBy(
      {
        description,
        scopes,
        unit: unit === 'none' ? undefined : unit,
        hiddenFromPublishing,
        codeSyntax: args.code_syntax && codeSyntax(source, args.code_syntax)
      },
      (value) => value !== undefined
    )
    const patch = unit === 'none' ? { ...given, unit: undefined } : given
    if (Object.keys(patch).length > 0) editor.updateVariableToken(id, patch)
    if (args.index !== undefined) {
      const order = collectionIds(editor, source.collectionId).filter((entry) => entry !== id)
      order.splice(args.index, 0, id)
      editor.setVariableOrder(source.collectionId, order)
    }
    const variable = variableOf(editor, id)
    return {
      id,
      name: variable.name,
      type: variable.type,
      description: variable.description,
      scopes: variable.scopes ?? [],
      code_syntax: variable.codeSyntax ?? {},
      unit: variable.unit ?? 'none',
      hidden_from_publishing: variable.hiddenFromPublishing,
      index: collectionIds(editor, source.collectionId).indexOf(id)
    }
  }
})

/** The ID of a collection's own variable; its names are told apart there, whatever others use them. */
function variableIn(editor: Editor, collectionId: string, ref: string): string {
  const held = collectionIds(editor, collectionId)
  if (held.includes(ref)) return ref
  const same = held.filter((id) => editor.getVariable(id)?.name === ref)
  if (same.length === 1) return same[0]
  const { id } = liveVariableNamed(editor.graph, ref)
  if (!held.includes(id)) throw new Error(`Not in this collection: ${ref}`)
  return id
}

function collectionIds(editor: Editor, collectionId: string): string[] {
  return [...(editor.getCollection(collectionId)?.variableIds ?? [])]
}

function codeSyntax(
  variable: Variable,
  changes: Partial<Record<(typeof CODE_SYNTAX_PLATFORMS)[number], string | null>>
): Variable['codeSyntax'] {
  const next: Variable['codeSyntax'] = {}
  for (const platform of CODE_SYNTAX_PLATFORMS) {
    const given = changes[platform]
    const name = given === undefined ? variable.codeSyntax?.[platform] : given
    if (name) next[platform] = name
  }
  return next
}

export const editCollection = defineEditorTool({
  name: 'edit_collection',
  description:
    'Rename a variable collection, put its variables in order, or name the HTML attribute its ' +
    'modes are switched by in exported CSS, such as data-theme.',
  input: v.strictObject({
    collection: collectionInputSchema,
    name: v.optional(nameSchema),
    order: v.optional(
      v.pipe(
        v.array(v.string()),
        v.description(
          'Variable IDs or names in order; those left out follow in the order they have'
        )
      )
    ),
    mode_attribute: v.optional(
      v.pipe(v.nullable(v.string()), v.description('null goes back to the usual one'))
    )
  }),
  run(editor, args) {
    const { id } = collectionOf(editor, args.collection)
    if (args.name !== undefined) editor.renameCollection(id, args.name)
    if (args.order) {
      const order = args.order.map((entry) => variableIn(editor, id, entry))
      editor.setVariableOrder(id, order)
    }
    if (args.mode_attribute !== undefined) {
      const attribute = args.mode_attribute?.trim()
      if (attribute && !isModeAttributeName(attribute))
        throw new Error(`"${attribute}" cannot name an attribute; use letters, digits, - and _`)
      editor.setModeAttribute(id, attribute)
    }
    return described(editor, id)
  }
})

function described(editor: Editor, id: string) {
  const collection = editor.getCollection(id)
  if (!collection) return { id }
  return {
    id,
    name: collection.name,
    mode_attribute: collection.modeAttribute ?? null,
    default_mode_id: collection.defaultModeId,
    modes: collection.modes.map((mode) => ({
      id: mode.modeId,
      name: mode.name,
      condition: mode.condition ?? null
    })),
    variable_ids: [...collection.variableIds]
  }
}

export const editMode = defineEditorTool({
  name: 'edit_mode',
  description:
    'Work with the modes (columns) of a variable collection, such as Light and Dark: add one, ' +
    'duplicate one with its values, rename, delete, make it the default, or give it the CSS ' +
    'selector or media query it applies under.',
  input: v.strictObject({
    collection: collectionInputSchema,
    action: v.picklist(['add', 'duplicate', 'rename', 'delete', 'set_default', 'set_condition']),
    mode: v.optional(v.pipe(v.string(), v.description('Mode ID or name; not needed for add'))),
    name: v.optional(v.pipe(nameSchema, v.description('For add, duplicate, and rename'))),
    condition: v.optional(
      v.pipe(
        v.nullable(v.string()),
        v.description('Such as "@media (prefers-color-scheme: dark)"; null removes it')
      )
    )
  }),
  run(editor, args) {
    const { action } = args
    const collection = collectionOf(editor, args.collection)
    const { id } = collection
    const mode = () => modeNamed(collection, needed(args.mode, 'mode', action)).modeId
    switch (action) {
      case 'add':
        if (!editor.addMode(id, args.name)) throw new Error('The mode could not be added')
        break
      case 'duplicate': {
        const copy = editor.duplicateMode(id, mode())
        if (!copy) throw new Error('The mode could not be duplicated')
        if (args.name !== undefined) editor.renameMode(id, copy, args.name)
        break
      }
      case 'rename':
        editor.renameMode(id, mode(), needed(args.name, 'name', action))
        break
      case 'delete':
        if (collection.modes.length === 1) throw new Error('A collection keeps at least one mode')
        editor.removeMode(id, mode())
        break
      case 'set_default':
        editor.setDefaultMode(id, mode())
        break
      case 'set_condition':
        editor.setModeCondition(
          id,
          mode(),
          needed(args.condition, 'condition', action) ?? undefined
        )
        break
    }
    return described(editor, id)
  }
})
