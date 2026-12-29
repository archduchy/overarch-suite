import * as v from 'valibot'

import { colorToHex } from '@open-pencil/scene-graph/color'
import {
  STATUS_WORKFLOW_PRESETS,
  type StatusState,
  type StatusWorkflowPreset
} from '@open-pencil/scene-graph/statuses'

import { defineEditorTool } from './define'
import { colorOf, named } from './layers'
import { nameSchema } from './schema'

// eslint-disable-next-line typescript/no-unsafe-type-assertion -- The keys of a constant record.
const PRESETS = Object.keys(STATUS_WORKFLOW_PRESETS) as [
  StatusWorkflowPreset,
  ...StatusWorkflowPreset[]
]

const DEFAULT_COLOR = '#8A8A8A'

export const editStatuses = defineEditorTool({
  name: 'edit_statuses',
  description:
    'Choose the statuses this document offers, which set_status gives to layers: start from a ' +
    'preset, or list them all in order. A listed status with the name of one there is keeps ' +
    'its layers, and `was` renames one; no two can share a name. Layers whose status is gone take the one `moves` names, ' +
    'or none.',
  input: v.strictObject({
    preset: v.optional(v.picklist(PRESETS)),
    statuses: v.optional(
      v.pipe(
        v.array(
          v.strictObject({
            name: v.pipe(nameSchema, v.maxLength(100)),
            color: v.optional(v.pipe(v.string(), v.description('Hex color'))),
            was: v.optional(v.pipe(v.string(), v.description('Its name until now')))
          })
        ),
        v.minLength(1)
      )
    ),
    moves: v.optional(
      v.pipe(
        v.record(v.string(), v.nullable(v.string())),
        v.description('Old status name to the new one its layers take')
      )
    )
  }),
  run(editor, { preset, statuses, moves = {} }) {
    const { graph } = editor
    if (preset !== undefined && statuses) throw new Error('Pass preset or statuses, not both')
    const before = editor.statusWorkflow().states
    let states: readonly StatusState[] = preset ? STATUS_WORKFLOW_PRESETS[preset].states : before
    if (statuses) {
      states = statuses.map(({ name: written, color, was }) => {
        const name = written.trim()
        const kept = was === undefined ? undefined : named(before, was, 'statuses')
        const known = kept ?? before.find((state) => state.name === name)
        return {
          id: known?.id ?? crypto.randomUUID(),
          name,
          color: color === undefined && known ? known.color : colorOf(graph, color ?? DEFAULT_COLOR)
        }
      })
      // The editor lets a person use a name twice; a tool knows statuses by name only.
      const names = states.map(({ name }) => name.toLowerCase())
      const twice = states.find(({ name }, index) => names.indexOf(name.toLowerCase()) < index)
      if (twice)
        throw new Error(`Each status needs a name of its own; "${twice.name}" is listed twice`)
      if (new Set(states.map(({ id }) => id)).size < states.length)
        throw new Error('Two of these statuses rename the same one; each can be listed once')
    }
    const byId = Object.fromEntries(
      Object.entries(moves).map(([from, to]) => [
        named(before, from, 'statuses').id,
        to === null ? null : named(states, to, 'statuses').id
      ])
    )
    if (preset ?? statuses)
      editor.setStatusWorkflow({ ...(preset ? { preset } : {}), states: [...states] }, byId)
    return {
      statuses: editor
        .statusWorkflow()
        .states.map(({ name, color }) => ({ name, color: colorToHex(color) }))
    }
  }
})
