import { memoize } from 'es-toolkit/function'
import { isEqual } from 'es-toolkit/predicate'
import * as v from 'valibot'

import type {
  SceneGraph,
  VariableLiteral,
  VariableType,
  VariableValue
} from '@open-pencil/scene-graph'
import { colorSchema } from '@open-pencil/scene-graph/color'
import {
  MAX_ACTION_DEPTH,
  MAX_ACTIONS,
  type PrototypeAction,
  type PrototypeConditional,
  type PrototypeSetMode,
  type PrototypeSetVariable
} from '@open-pencil/scene-graph/prototype'
import {
  collectionHoldsMode,
  easingSchema,
  getNodeVariableModeId,
  resolveVariableInModes,
  resolveVariableValue,
  VariableFormulaError
} from '@open-pencil/scene-graph/variables'

import { reconcileVariableLayouts } from '#core/layout/variables'

/** Text an action makes longer than this is not kept, so one that repeats cannot fill memory. */
const MOST_TEXT = 10_000

/** What the actions of a playing prototype gave variables, which the document knows nothing of. */
export interface LiveVariables {
  /** Values by variable and then by mode. */
  values: ReadonlyMap<string, ReadonlyMap<string, VariableLiteral>>
  /** The mode the page shows, by collection. */
  modes: ReadonlyMap<string, string>
  /** Tells one state from another; empty while nothing is set. */
  key: string
}

const NOTHING_SET: LiveVariables = { values: new Map(), modes: new Map(), key: '' }

/** The mode a layer is in for a collection, the one an action has its page show taken in. */
function liveMode(
  graph: SceneGraph,
  nodeId: string,
  collectionId: string,
  modes: LiveVariables['modes']
): string {
  const shown = modes.get(collectionId)
  let node = shown === undefined ? undefined : graph.getNode(nodeId)
  while (node) {
    if (node.type === 'CANVAS' && shown !== undefined) return shown
    const own = node.variableModes[collectionId]
    if (own && collectionHoldsMode(graph, collectionId, own)) return own
    node = node.parentId ? graph.getNode(node.parentId) : undefined
  }
  return getNodeVariableModeId(graph, nodeId, collectionId)
}

/** How long values may take to work out, in milliseconds of every `WORK_SPAN` of them. */
const MOST_WORK = 1000
const WORK_SPAN = 10_000

/** What a layer reads variables as: the mode it is in for each collection, and the values so far. */
interface Reading {
  nodeId: string
  live: LiveVariables
  modeFor: (collectionId: string) => string
  set: ReadonlyMap<string, VariableLiteral>
  known: Map<string, VariableLiteral>
}

/**
 * Works out values as a layer reads them with what actions set so far. It gives up on them once
 * they have taken far longer than any real prototype's, as formulas from someone else can be made
 * to take minutes.
 */
function createValueReader() {
  let reading: Reading | null = null
  let since = -Infinity
  let worked = 0

  function readingOf(graph: SceneGraph, nodeId: string, live: LiveVariables): Reading {
    if (reading?.nodeId === nodeId && reading.live === live) return reading
    const modeFor = memoize((collectionId: string) =>
      liveMode(graph, nodeId, collectionId, live.modes)
    )
    const set = new Map<string, VariableLiteral>()
    for (const [id, byMode] of live.values) {
      const variable = graph.variables.get(id)
      const now = variable && byMode.get(modeFor(variable.collectionId))
      if (now !== undefined) set.set(id, now)
    }
    reading = { nodeId, live, modeFor, set, known: new Map() }
    return reading
  }

  return {
    /** Has the next value read the graph anew, which may have changed since the last. */
    forget(): void {
      reading = null
    },
    /**
     * The value, or undefined when it cannot be worked out. It reads `graph` as it was drawn last:
     * drawing a screen again for each action would take a long list of them minutes.
     */
    valueAt(
      graph: SceneGraph,
      nodeId: string,
      value: VariableValue,
      live: LiveVariables
    ): VariableLiteral | undefined {
      const start = performance.now()
      if (start - since > WORK_SPAN) {
        since = start
        worked = 0
      }
      if (worked >= MOST_WORK) return undefined
      const { modeFor, set, known } = readingOf(graph, nodeId, live)
      // Asked once for every variable worked out on the way, so it is where the time is watched.
      const timedModeFor = (collectionId: string) => {
        if (worked + performance.now() - start > MOST_WORK)
          throw new VariableFormulaError('Values take too long to work out')
        return modeFor(collectionId)
      }
      try {
        return resolveVariableValue(value, (id) =>
          resolveVariableInModes(graph, id, timedModeFor, new Set(), known, set)
        )
      } catch (error) {
        if (error instanceof VariableFormulaError || error instanceof v.ValiError) return undefined
        throw error
      } finally {
        worked += performance.now() - start
      }
    }
  }
}

const numberSchema = v.pipe(v.number(), v.finite())
/** What a variable of each type holds. */
const HELD = {
  FLOAT: numberSchema,
  TIMING: numberSchema,
  STRING: v.pipe(v.string(), v.maxLength(MOST_TEXT)),
  BOOLEAN: v.boolean(),
  COLOR: colorSchema,
  EASING: easingSchema
} satisfies Record<VariableType, v.GenericSchema>

/** Whether a variable holds a value; one of a type unknown here, as others may send, holds none. */
const holds = (type: VariableType, value: unknown): value is VariableLiteral =>
  Object.hasOwn(HELD, type) && v.is(HELD[type], value)

/** An action that changes the variables of a playing prototype, or the mode its page shows. */
export type VariableAction = PrototypeSetVariable | PrototypeSetMode

/**
 * The variables of a playing prototype. An action changes them for every screen at once; going
 * back keeps them, and starting over takes them all back, as in Figma.
 */
export function createLiveVariables() {
  const reader = createValueReader()
  let live = NOTHING_SET
  let changes = 0

  function keep(values: LiveVariables['values'], modes: LiveVariables['modes']): void {
    live = { values, modes, key: String(++changes) }
  }

  /** Gives a variable what its action works out, in the mode the layer `nodeId` is in. */
  function setVariable(graph: SceneGraph, nodeId: string, action: PrototypeSetVariable): void {
    const variable = action.variableId === null ? undefined : graph.variables.get(action.variableId)
    if (!variable || action.value === null) return
    const value = reader.valueAt(graph, nodeId, action.value, live)
    if (!holds(variable.type, value)) return
    const mode = liveMode(graph, nodeId, variable.collectionId, live.modes)
    if (isEqual(live.values.get(variable.id)?.get(mode), value)) return
    const byMode = new Map(live.values.get(variable.id)).set(mode, value)
    keep(new Map(live.values).set(variable.id, byMode), live.modes)
  }

  function setMode(graph: SceneGraph, { collectionId, modeId }: PrototypeSetMode): void {
    if (collectionId === null || modeId === null) return
    if (!graph.variableCollections.has(collectionId)) return
    if (!collectionHoldsMode(graph, collectionId, modeId)) return
    if (live.modes.get(collectionId) === modeId) return
    keep(live.values, new Map(live.modes).set(collectionId, modeId))
  }

  return {
    get current() {
      return live
    },
    set(graph: SceneGraph, nodeId: string, action: VariableAction): void {
      if (action.type === 'SET_VARIABLE') setVariable(graph, nodeId, action)
      else setMode(graph, action)
    },
    /**
     * The actions a conditional comes to for a layer now: those of its first block whose condition
     * is true, else those of a last block that has none. An if still without its condition is
     * passed by.
     */
    choose(
      graph: SceneGraph,
      nodeId: string,
      { blocks }: PrototypeConditional
    ): readonly PrototypeAction[] {
      const chosen = blocks.find(({ condition }, index) =>
        condition === null
          ? index > 0 && index === blocks.length - 1
          : reader.valueAt(graph, nodeId, condition, live) === true
      )
      return chosen?.actions ?? []
    },
    forget: reader.forget,
    reset(): void {
      live = NOTHING_SET
    }
  }
}

/** How many plain actions one link counts as, for the screens it may have drawn anew. */
const LINK_COST = 20

/**
 * Carries out actions in turn, with `play` for each that is no conditional, as they come to it. A
 * list far longer than anyone makes ends early, so a document cannot hold up the app.
 */
export function runActions(
  actions: readonly PrototypeAction[],
  choose: (conditional: PrototypeConditional) => readonly PrototypeAction[],
  play: (action: Exclude<PrototypeAction, PrototypeConditional>) => void
): void {
  let left = MAX_ACTIONS
  const runAll = (list: readonly PrototypeAction[], depth: number) => {
    for (const action of list) {
      if (left <= 0) return
      left -= action.type === 'NODE' ? LINK_COST : 1
      if (action.type !== 'CONDITIONAL') play(action)
      else if (depth < MAX_ACTION_DEPTH) runAll(choose(action), depth + 1)
    }
  }
  runAll(actions, 0)
}

/**
 * Shows a private graph's screen with what a playing prototype's actions gave its variables. The
 * graph gets variables of its own, as it reads the document's until then.
 */
export function applyLiveVariables(
  graph: SceneGraph,
  rootId: string,
  { values, modes }: LiveVariables
): void {
  const variables = new Map(graph.variables)
  for (const [id, byMode] of values) {
    const variable = variables.get(id)
    if (variable)
      variables.set(id, {
        ...variable,
        valuesByMode: { ...variable.valuesByMode, ...Object.fromEntries(byMode) }
      })
  }
  graph.variables = variables
  const page = graph.closest(rootId, (node) => node.type === 'CANVAS')
  if (page && modes.size > 0)
    graph.updateNode(page.id, {
      variableModes: { ...page.variableModes, ...Object.fromEntries(modes) }
    })
  reconcileVariableLayouts(
    graph,
    modes.size > 0 ? { subtrees: [rootId] } : { variables: values.keys() }
  )
}
