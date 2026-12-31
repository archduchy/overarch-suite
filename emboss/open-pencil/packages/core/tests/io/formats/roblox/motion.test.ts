import { describe, expect, test } from 'bun:test'

import { easingPreset } from '@open-pencil/scene-graph/variables'

import { screenMotion } from '#core/io/formats/roblox/motion'
import { nearestEasing } from '#core/io/formats/roblox/motion/easing'

import { movingShop } from './moving'

/** The line of the script's table that begins with the object `name` and what follows it. */
function rowOf(script: string, name: string, key: string): string {
  const row = script
    .split('\n')
    .find((line) => line.includes(`{ "${name}", 1 } }`) && line.includes(`${key} = {`))
  if (row === undefined) throw new Error(`No ${key} of "${name}" in the script`)
  return row
}

describe('the movements of a screen for Roblox', () => {
  test('a button gets the look of each state, and what only a state has', async () => {
    const { graph, screen, button } = movingShop()
    const { script, buttons } = await screenMotion(graph, screen.id, {})
    expect(buttons).toEqual([
      { id: button.id, name: 'Buy', states: ['hover', 'pressed', 'locked'] }
    ])
    if (script === null) throw new Error('No script')
    const look = rowOf(script, 'Buy', 'Idle')
    expect(look).toContain('Idle = { BackgroundColor3 = Color3.new(0.2, 0.4, 0.9) }')
    expect(look).toContain('Hover = { BackgroundColor3 = Color3.new(0.4, 0.6, 1) }')
    expect(look).toContain('Press = { BackgroundColor3 = Color3.new(0.1, 0.2, 0.5) }')
    expect(look).toContain('NonInteractable = { BackgroundColor3 = Color3.new(0.5, 0.5, 0.5) }')
    expect(rowOf(script, 'Label', 'Idle')).toContain('NonInteractable = { Text = "Locked" }')
    expect(rowOf(script, 'UIStroke', 'Idle')).toContain(
      'Idle = { Transparency = 1 }, Hover = { Transparency = 0 }'
    )
    expect(rowOf(script, 'Bar', 'Idle')).toContain(
      'Idle = { Visible = false }, NonInteractable = { Visible = true }'
    )
  })

  test('keyframes become keys, and a channel without a Roblox property is named', async () => {
    const { graph, screen, sign, title } = movingShop()
    const { script, movements, left } = await screenMotion(graph, screen.id, {})
    expect(movements.map(({ id }) => id)).toEqual([sign.id, title.id])
    expect(left).toEqual(['Banner: width'])
    if (script === null) throw new Error('No script')
    expect(script).toContain('local DURATION, LOOP = 2, true')
    const moves = rowOf(script, 'Sign', 'y')
    expect(moves).toContain('{ 1, -20, Enum.EasingStyle.')
    // A spring has no Roblox easing: it is written as many short steps that end on the value.
    expect(moves).toContain('{ 2, 1.5, Enum.EasingStyle.Linear')
    expect(rowOf(script, 'Banner', 'show')).toContain('{ 0, 0 }, { 0.5, 1, Enum.EasingStyle.')
  })

  test('the design keeps its state while the others are read', async () => {
    const { graph, screen, button } = movingShop()
    const before = structuredClone(graph.getNode(button.id))
    await screenMotion(graph, screen.id, {})
    expect(graph.getNode(button.id)).toEqual(before)
  })

  test('a screen where nothing moves gives no script', async () => {
    const { graph, set } = movingShop()
    const still = graph.createNode('FRAME', graph.getPages()[0].id, { width: 100, height: 100 })
    expect(set.childIds).toHaveLength(4)
    expect(await screenMotion(graph, still.id, {})).toEqual({
      script: null,
      buttons: [],
      movements: [],
      left: []
    })
  })

  test('an easing is matched to the nearest of Roblox, and says how far off it is', () => {
    expect(nearestEasing(easingPreset('LINEAR'), 1).off).toBeLessThan(0.001)
    expect(nearestEasing(easingPreset('SPRING_PRESET_TWO'), 1).off).toBeGreaterThan(0.04)
  })
})
