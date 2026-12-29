/** A position for a popover to open beside, as floating-ui measures one. */
export interface PickerReference {
  getBoundingClientRect: () => DOMRect
  contextElement: Element
}

/**
 * Where a picker opened from a side panel goes: beside the whole panel, level with its trigger, so
 * it lies over the canvas rather than over the panel, as Figma's does. The panel is the closest
 * element marked `data-picker-boundary`; a trigger outside one has no such place.
 */
export function panelPickerReference(trigger: Element | undefined): PickerReference | undefined {
  const panel = trigger?.closest('[data-picker-boundary]')
  if (!trigger || !panel) return undefined
  return {
    contextElement: trigger,
    getBoundingClientRect: () => {
      const across = panel.getBoundingClientRect()
      const along = trigger.getBoundingClientRect()
      return new DOMRect(across.x, along.y, across.width, along.height)
    }
  }
}
