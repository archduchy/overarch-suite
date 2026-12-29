import { computed, type ComputedRef } from 'vue'

import type { Editor } from '@open-pencil/core'
import type { SceneNode, VariableWidthPoint, VectorNetwork } from '@open-pencil/scene-graph'
import {
  canVaryWidth,
  drawnWidthProfile,
  flippedWidthPoints,
  isWidthShape,
  profileWidthPoints,
  widthNetwork,
  widthPointChanges,
  type DrawnWidthProfile,
  type WidthProfile
} from '@open-pencil/scene-graph/stroke-widths'

import { MIXED } from '#vue/controls/node-props/use'
import type { MixedValue } from '#vue/controls/node-props/use'

/** The width profile the selected layers' strokes share. */
export interface WidthProfileState {
  profile: MixedValue<DrawnWidthProfile['profile']>
  /**
   * Whether it can change: dashes, rounded corners, arcs, and sides with weights of their own keep
   * one width.
   */
  enabled: boolean
}

function varyingNetwork(node: SceneNode): VectorNetwork | null {
  const network = widthNetwork(node)
  return canVaryWidth(network) ? network : null
}

const dashed = (node: SceneNode) =>
  node.strokes.some(({ dashPattern }) => (dashPattern?.length ?? 0) > 0)

/** What a layer's stroke draws; null for one that never has a width profile, as a frame. */
function profileOf(node: SceneNode): DrawnWidthProfile['profile'] | null {
  const network = varyingNetwork(node)
  if (network) return drawnWidthProfile(network, node.variableWidthPoints).profile
  return isWidthShape(node.type) ? 'UNIFORM' : null
}

/** The selection's width profile, null when one of its layers has none to choose. */
export function createWidthProfileState(nodes: ComputedRef<SceneNode[]>) {
  return computed((): WidthProfileState | null => {
    const profiles = nodes.value.map(profileOf)
    const first = profiles.at(0)
    if (!first || profiles.includes(null)) return null
    return {
      profile: profiles.every((profile) => profile === first) ? first : MIXED,
      enabled: !nodes.value.some((node) => dashed(node) || !varyingNetwork(node))
    }
  })
}

export function createWidthProfileActions(editor: Editor, nodes: ComputedRef<SceneNode[]>) {
  function change(
    label: string,
    pointsOf: (network: VectorNetwork, node: SceneNode) => VariableWidthPoint[]
  ) {
    // A path open for editing keeps what was edited before, in a step of its own.
    editor.commitNodeEditChanges()
    editor.editTogether(label, () => {
      for (const node of nodes.value) {
        const network = varyingNetwork(node)
        if (!network) continue
        const changes = widthPointChanges(node, pointsOf(network, node))
        editor.updateNodeWithUndo(node.id, changes, label)
      }
    })
  }

  return {
    /** Gives every selected stroke a profile, from each path's start to its end. */
    setWidthProfile: (profile: WidthProfile) =>
      change('Change width profile', (network) => profileWidthPoints(network, profile)),
    /** Turns the widths of every selected stroke end to end. */
    flipWidthProfile: () =>
      change('Flip width profile', (network, node) =>
        flippedWidthPoints(network, node.variableWidthPoints)
      )
  }
}
