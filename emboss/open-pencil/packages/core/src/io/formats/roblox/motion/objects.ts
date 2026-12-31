import type { RobloxItem } from '#core/io/formats/roblox/file/values'
import { childSteps, type RobloxSteps } from '#core/io/formats/roblox/luau/tree'
import type { RobloxObject } from '#core/io/formats/roblox/types'

/** An object of the screen with what the file says of it, and its place under the ScreenGui. */
export interface FiledObject {
  object: RobloxObject
  item: RobloxItem
  steps: RobloxSteps
  holder: FiledObject | null
}

/** Every object of `screen`, whose file is the ScreenGui `gui`, each after what holds it. */
export function filedObjects(screen: RobloxObject, gui: RobloxItem): FiledObject[] {
  const all: FiledObject[] = []
  const add = (
    objects: readonly RobloxObject[],
    items: readonly RobloxItem[],
    from: RobloxSteps,
    holder: FiledObject | null
  ) => {
    const steps = childSteps(items)
    // Its modifiers come before the objects an object holds.
    const first = items.length - objects.length
    objects.forEach((object, index) => {
      const item = items[first + index]
      const filed = { object, item, steps: [...from, steps[first + index]], holder }
      all.push(filed)
      add(object.children, item.children, filed.steps, filed)
    })
  }
  add([screen], gui.children, [], null)
  return all
}

/** The objects that stand for a layer, without those inside another of them. */
export function objectsOf(all: readonly FiledObject[], nodeId: string): FiledObject[] {
  return all.filter(({ object, holder }) => {
    if (object.nodeId !== nodeId) return false
    for (let around = holder; around; around = around.holder)
      if (around.object.nodeId === nodeId) return false
    return true
  })
}
