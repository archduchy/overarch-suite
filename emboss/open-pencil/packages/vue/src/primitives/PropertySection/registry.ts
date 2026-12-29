import type { PropertySectionActionAPI } from '#vue/primitives/PropertySection/types'

/** The mounted sections by their root elements, which drop out of it by themselves. */
const sections = new WeakMap<Element, PropertySectionActionAPI>()

/** Makes a section reachable from its element; returns what ends that. */
export function registerPropertySection(
  element: Element,
  actions: PropertySectionActionAPI
): () => void {
  sections.set(element, actions)
  return () => {
    if (sections.get(element) === actions) sections.delete(element)
  }
}

/**
 * What opens and closes the section `element` is the root of, for code outside the section, such
 * as a search that leads to a control in it. Undefined for an element that is no section's root.
 */
export function propertySectionActions(element: Element): PropertySectionActionAPI | undefined {
  return sections.get(element)
}
