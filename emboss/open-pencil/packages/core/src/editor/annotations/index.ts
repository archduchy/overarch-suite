import { isEqual } from 'es-toolkit'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  annotationCategories,
  canAnnotate,
  keepAnnotationCategories,
  measurementAxis,
  measurementTarget,
  newMeasurementId,
  type AnnotationCategory,
  type LayerAnnotation,
  type LayerMeasurement,
  type MeasurementEnd,
  type MeasurementOffset
} from '@open-pencil/scene-graph/annotations'

import type {
  AnnotationRef,
  MeasurementDraft,
  OpenAnnotation
} from '#core/canvas/annotations/types'
import { recordEdit } from '#core/editor/history/edit'
import type { EditorContext } from '#core/editor/types'

/** A note's own values; what Figma keeps beside them follows from the change. */
export type AnnotationValues = Pick<LayerAnnotation, 'text' | 'properties' | 'categoryId'>

/** The undo steps the actions here record, which are all inspect mode steps back through. */
const ANNOTATION_STEPS = {
  addAnnotation: 'Add annotation',
  editAnnotation: 'Edit annotation',
  removeAnnotation: 'Remove annotation',
  addMeasurement: 'Add measurement',
  editMeasurement: 'Edit measurement',
  removeMeasurement: 'Remove measurement'
} as const

const ANNOTATION_STEP_LABELS: ReadonlySet<string> = new Set(Object.values(ANNOTATION_STEPS))

/** Whether an undo step changed only notes or measurements. */
export function isAnnotationStep(step: { label: string }): boolean {
  return ANNOTATION_STEP_LABELS.has(step.label)
}

/** The notes on layers and the measurements between them, and the commands that change them. */
export function createAnnotationActions(ctx: EditorContext) {
  function edit(label: string, run: () => void): void {
    recordEdit(ctx, { label, selection: 'keep' }, run)
    ctx.requestRender()
  }

  /** The layer whose notes may change: one that has notes, and is not locked. */
  function annotatable(nodeId: string): SceneNode | null {
    const node = ctx.graph.getNode(nodeId)
    if (!node || !canAnnotate(ctx.graph, node)) return null
    return ctx.graph.closest(nodeId, (layer) => layer.locked) ? null : node
  }

  function cleaned(values: AnnotationValues): AnnotationValues {
    return { ...values, text: values.text.trim(), properties: [...new Set(values.properties)] }
  }

  function isEmpty({ text, properties }: AnnotationValues): boolean {
    return text === '' && properties.length === 0
  }

  /** Adds a note to a layer in one undo step; returns its index, or null when it takes none. */
  function addAnnotation(nodeId: string, values: AnnotationValues): number | null {
    const node = annotatable(nodeId)
    const note = cleaned(values)
    if (!node || isEmpty(note)) return null
    const index = node.annotations.length
    edit(ANNOTATION_STEPS.addAnnotation, () => {
      if (note.categoryId !== null) keepAnnotationCategories(ctx.graph)
      ctx.graph.updateNode(nodeId, { annotations: [...node.annotations, note] })
    })
    return index
  }

  /** Changes a layer's note in one undo step; one left without text and properties goes. */
  function updateAnnotation(
    nodeId: string,
    index: number,
    changes: Partial<AnnotationValues>
  ): boolean {
    const node = annotatable(nodeId)
    const before = node?.annotations.at(index)
    if (!node || !before || index < 0) return false
    const { figRichText, ...rest } = before
    const values = cleaned({ ...rest, ...changes })
    if (isEmpty(values)) return removeAnnotation(nodeId, index)
    // Figma's formatted text says what the plain one did, so it goes once that changes.
    const kept = figRichText !== undefined && values.text === before.text.trim()
    const note: LayerAnnotation = {
      ...rest,
      ...values,
      text: kept ? before.text : values.text,
      ...(kept && { figRichText })
    }
    if (isEqual(note, before)) return false
    edit(ANNOTATION_STEPS.editAnnotation, () => {
      if (note.categoryId !== null) keepAnnotationCategories(ctx.graph)
      ctx.graph.updateNode(nodeId, { annotations: node.annotations.with(index, note) })
    })
    return true
  }

  function removeAnnotation(nodeId: string, index: number): boolean {
    const node = annotatable(nodeId)
    if (!node || !(index in node.annotations)) return false
    edit(ANNOTATION_STEPS.removeAnnotation, () =>
      ctx.graph.updateNode(nodeId, { annotations: node.annotations.toSpliced(index, 1) })
    )
    return true
  }

  /** The page a measurement between two layers' edges goes on, or null when it takes none. */
  function measurementPage(start: MeasurementEnd, end: MeasurementEnd): SceneNode | null {
    if (measurementAxis(start.side) !== measurementAxis(end.side)) return null
    if (start.nodeId === end.nodeId && start.side === end.side) return null
    const pages = [start, end].map(({ nodeId }) =>
      measurementTarget(ctx.graph, nodeId)?.id === nodeId ? ctx.graph.pageOf(nodeId) : null
    )
    if (pages[0] === null || pages[0] !== pages[1]) return null
    return ctx.graph.getNode(pages[0]) ?? null
  }

  /** Saves the distance between two layers' edges in one undo step; returns its ID, or null. */
  function addMeasurement(
    start: MeasurementEnd,
    end: MeasurementEnd,
    offset: MeasurementOffset = { type: 'INNER', relative: 0 }
  ): string | null {
    const page = measurementPage(start, end)
    if (!page) return null
    const id = newMeasurementId()
    const measurement: LayerMeasurement = {
      id,
      start: { ...start },
      end: { ...end },
      offset: { ...offset },
      freeText: ''
    }
    edit(ANNOTATION_STEPS.addMeasurement, () =>
      ctx.graph.updateNode(page.id, { measurements: [...page.measurements, measurement] })
    )
    return id
  }

  function pageWithMeasurement(id: string) {
    for (const page of ctx.graph.getPages()) {
      const index = page.measurements.findIndex((measurement) => measurement.id === id)
      if (index !== -1) return { page, index, measurement: page.measurements[index] }
    }
    return null
  }

  function getMeasurement(id: string): LayerMeasurement | null {
    return pageWithMeasurement(id)?.measurement ?? null
  }

  /** Changes what a measurement shows or where its line runs, in one undo step. */
  function updateMeasurement(
    id: string,
    changes: Partial<Pick<LayerMeasurement, 'freeText' | 'offset'>>
  ): boolean {
    const found = pageWithMeasurement(id)
    if (!found) return false
    const { page, index, measurement } = found
    const next = { ...measurement, ...changes }
    if (isEqual(next, measurement)) return false
    edit(ANNOTATION_STEPS.editMeasurement, () =>
      ctx.graph.updateNode(page.id, { measurements: page.measurements.with(index, next) })
    )
    return true
  }

  function removeMeasurement(id: string): boolean {
    const found = pageWithMeasurement(id)
    if (!found) return false
    const { page, index } = found
    edit(ANNOTATION_STEPS.removeMeasurement, () =>
      ctx.graph.updateNode(page.id, { measurements: page.measurements.toSpliced(index, 1) })
    )
    return true
  }

  /** Opens a note or measurement for its editor, or closes it with null. */
  function openAnnotation(open: OpenAnnotation | null): void {
    if (isEqual(ctx.state.annotations.open, open)) return
    ctx.state.annotations = { ...ctx.state.annotations, open }
    ctx.requestRepaint()
  }

  function setAnnotationHover(hovered: AnnotationRef | null): void {
    if (isEqual(ctx.state.annotations.hovered, hovered)) return
    ctx.state.annotations = { ...ctx.state.annotations, hovered }
    ctx.requestRepaint()
  }

  function setMeasurementDraft(draft: MeasurementDraft | null): void {
    if (isEqual(ctx.state.annotations.draft, draft)) return
    ctx.state.annotations = { ...ctx.state.annotations, draft }
    ctx.requestRepaint()
  }

  ctx.onEditorEvent('tool:changed', (_tool, previous) => {
    if (previous === 'MEASURE') setMeasurementDraft(null)
  })
  ctx.onEditorEvent('page:changed', () => {
    openAnnotation(null)
    setAnnotationHover(null)
    setMeasurementDraft(null)
  })

  return {
    annotationCategories: (): readonly AnnotationCategory[] => annotationCategories(ctx.graph),
    addAnnotation,
    updateAnnotation,
    removeAnnotation,
    getMeasurement,
    addMeasurement,
    updateMeasurement,
    removeMeasurement,
    openAnnotation,
    setAnnotationHover,
    setMeasurementDraft
  }
}
