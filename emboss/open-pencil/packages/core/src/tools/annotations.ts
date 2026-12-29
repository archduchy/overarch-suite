import * as v from 'valibot'

import type { SceneGraph } from '@open-pencil/scene-graph'
import {
  annotatedLayersOnPage,
  annotationCategories,
  annotationCategoryLabel,
  annotationPropertyValue,
  ANNOTATION_PROPERTIES,
  canAnnotate,
  findAnnotationCategory,
  keepAnnotationCategories,
  measurementLine
} from '@open-pencil/scene-graph/annotations'

import { graphOf } from '#core/figma-api/graph'
import { nodeOf } from '#core/openpencil-api/behaviours'
import { defineTool, toolFailure } from '#core/tools/schema'

function listedAnnotations(graph: SceneGraph, pageId: string, page: string, only?: string) {
  return annotatedLayersOnPage(graph, pageId)
    .filter((node) => only === undefined || node.id === only)
    .flatMap((node) =>
      node.annotations.map((note, index) => {
        const category = findAnnotationCategory(graph, note.categoryId)
        return {
          node: node.id,
          name: node.name,
          page,
          index,
          text: note.text,
          category: category ? annotationCategoryLabel(category) : null,
          properties: Object.fromEntries(
            note.properties.map((name) => [name, annotationPropertyValue(graph, node, name)])
          )
        }
      })
    )
}

function listedMeasurements(graph: SceneGraph, pageId: string, page: string, only?: string) {
  return (graph.getNode(pageId)?.measurements ?? []).flatMap((measurement) => {
    const { id, start, end, freeText } = measurement
    if (only !== undefined && start.nodeId !== only && end.nodeId !== only) return []
    const line = measurementLine(graph, pageId, measurement)
    if (!line) return []
    return [{ id, page, start, end, distance: line.distance, ...(freeText && { text: freeText }) }]
  })
}

/** A category notes can use, by the name `list_annotations` gives it. */
export function categoryNamed(graph: SceneGraph, name: string) {
  const categories = annotationCategories(graph)
  const chosen = categories.find((entry) => annotationCategoryLabel(entry) === name)
  if (chosen) return chosen
  const names = categories.map(annotationCategoryLabel).join(', ')
  throw new Error(`No category named ${name}; the document has ${names}`)
}

export const listAnnotations = defineTool({
  name: 'list_annotations',
  description:
    'Read the developer notes on layers, with the properties each one pins and their values ' +
    'now, the saved measurements between layers, and the category names notes can use.',
  execution: { kind: 'sync', mutation: 'none' },
  input: v.strictObject({
    node: v.optional(v.pipe(v.string(), v.description('Only this layer’s, by ID')))
  }),
  execute: (figma, { node }) => {
    try {
      const graph = graphOf(figma)
      const only = node === undefined ? undefined : nodeOf(graph, node).id
      const pages = graph.getPages()
      return {
        categories: annotationCategories(graph).map(annotationCategoryLabel),
        annotations: pages.flatMap(({ id, name }) => listedAnnotations(graph, id, name, only)),
        measurements: pages.flatMap(({ id, name }) => listedMeasurements(graph, id, name, only))
      }
    } catch (error) {
      return toolFailure(error)
    }
  }
})

export const addAnnotation = defineTool({
  name: 'add_annotation',
  description:
    'Add a note for developers to a layer: text, layer properties to show beside it with their ' +
    'live values, or both. Drawn beside the design, never in exports.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    node: v.pipe(v.string(), v.description('Layer ID')),
    text: v.optional(v.string()),
    properties: v.optional(v.array(v.picklist(ANNOTATION_PROPERTIES))),
    category: v.optional(v.pipe(v.string(), v.description('A category name from list_annotations')))
  }),
  execute: (figma, { node: id, text = '', properties = [], category }) => {
    try {
      const graph = graphOf(figma)
      const node = nodeOf(graph, id)
      if (!canAnnotate(graph, node)) {
        throw new Error(
          `${node.name} cannot have annotations; annotate the instance or frame around it`
        )
      }
      const note = { text: text.trim(), properties: [...new Set(properties)] }
      if (note.text === '' && note.properties.length === 0)
        throw new Error('An annotation needs text or properties')
      const chosen = category === undefined ? undefined : categoryNamed(graph, category)
      if (chosen) keepAnnotationCategories(graph)
      const index = node.annotations.length
      graph.updateNode(node.id, {
        annotations: [...node.annotations, { ...note, categoryId: chosen?.id ?? null }]
      })
      return { node: node.id, index }
    } catch (error) {
      return toolFailure(error)
    }
  }
})

export const removeAnnotation = defineTool({
  name: 'remove_annotation',
  description: 'Remove a note from a layer by its index in list_annotations.',
  execution: { kind: 'sync', mutation: 'document' },
  input: v.strictObject({
    node: v.pipe(v.string(), v.description('Layer ID')),
    index: v.pipe(v.number(), v.integer(), v.minValue(0))
  }),
  execute: (figma, { node: id, index }) => {
    try {
      const graph = graphOf(figma)
      const node = nodeOf(graph, id)
      const count = node.annotations.length
      if (index >= count) throw new Error(`${node.name} has ${count} annotations, from index 0`)
      const annotations = node.annotations.toSpliced(index, 1)
      graph.updateNode(node.id, { annotations })
      return { node: node.id, left: annotations.length }
    } catch (error) {
      return toolFailure(error)
    }
  }
})
