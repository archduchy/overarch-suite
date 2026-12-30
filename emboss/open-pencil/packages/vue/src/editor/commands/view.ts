import { computed } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'

import type { EditorCommandMapOptions } from './context'
import { isHidingOthers, toggleHideOthers } from './layer-batch'
import type { EditorCommand, EditorCommandId } from './types'

export function createViewCommands({
  editor,
  capabilities,
  messages: t
}: EditorCommandMapOptions): Record<Extract<EditorCommandId, `view.${string}`>, EditorCommand> {
  return {
    'view.toggleGuides': {
      id: 'view.toggleGuides',
      get label() {
        return t.value.layoutGuides
      },
      enabled: computed(() => true),
      run: () => {
        editor.state.showGuides = editor.state.showGuides === false
        if (!editor.state.showGuides) editor.setSelectedGuide(null)
        editor.requestRepaint()
      }
    },
    'view.toggleOutlines': {
      id: 'view.toggleOutlines',
      get label() {
        return t.value.showOutlines
      },
      enabled: computed(() => true),
      run: () => {
        editor.state.outlineView = !editor.state.outlineView
        editor.requestRepaint()
      }
    },
    'view.togglePixelPreview': {
      id: 'view.togglePixelPreview',
      get label() {
        return t.value.pixelPreview
      },
      enabled: computed(() => true),
      run: () => {
        editor.state.pixelPreview = editor.state.pixelPreview ? 0 : 1
        editor.requestRepaint()
      }
    },
    'view.toggleAnnotations': {
      id: 'view.toggleAnnotations',
      get label() {
        return t.value.annotations
      },
      enabled: computed(() => true),
      run: () => {
        editor.state.showAnnotations = editor.state.showAnnotations === false
        if (!editor.state.showAnnotations) editor.openAnnotation(null)
        editor.requestRepaint()
      }
    },
    'view.toggleInspect': {
      id: 'view.toggleInspect',
      get label() {
        return t.value.inspect
      },
      enabled: computed(() => resolveEditorProfile(editor.state).editChrome),
      run: () => editor.toggleInspect()
    },
    'view.collapseLayers': {
      id: 'view.collapseLayers',
      get label() {
        return t.value.collapseLayers
      },
      enabled: computed(() => true),
      run: () => editor.collapseAllLayers()
    },
    'view.hideOthers': {
      id: 'view.hideOthers',
      get label() {
        return t.value.hideOthers
      },
      enabled: computed(() => isHidingOthers(editor) || editor.state.selectedIds.size > 0),
      run: () => toggleHideOthers(editor)
    },
    'view.zoom100': {
      id: 'view.zoom100',
      get label() {
        return t.value.zoomTo100
      },
      enabled: computed(() => true),
      run: () => editor.zoomTo100()
    },
    'view.zoomFit': {
      id: 'view.zoomFit',
      get label() {
        return t.value.zoomToFit
      },
      enabled: computed(() => true),
      run: () => editor.zoomToFit()
    },
    'view.zoomSelection': {
      id: 'view.zoomSelection',
      get label() {
        return t.value.zoomToSelection
      },
      enabled: capabilities.canZoomToSelection,
      run: () => editor.zoomToSelection()
    },
    'view.zoomNextFrame': {
      id: 'view.zoomNextFrame',
      get label() {
        return t.value.zoomToNextFrame
      },
      enabled: computed(() => true),
      run: () => editor.zoomToNextFrame()
    },
    'view.zoomPreviousFrame': {
      id: 'view.zoomPreviousFrame',
      get label() {
        return t.value.zoomToPreviousFrame
      },
      enabled: computed(() => true),
      run: () => editor.zoomToPreviousFrame()
    },
    'view.nextPage': {
      id: 'view.nextPage',
      get label() {
        return t.value.nextPage
      },
      enabled: computed(() => true),
      run: () => void editor.switchToNextPage()
    },
    'view.previousPage': {
      id: 'view.previousPage',
      get label() {
        return t.value.previousPage
      },
      enabled: computed(() => true),
      run: () => void editor.switchToPreviousPage()
    }
  }
}
