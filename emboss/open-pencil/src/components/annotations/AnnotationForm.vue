<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'

import {
  annotatableProperties,
  annotationCategoryLabel,
  annotationPropertyValue,
  type AnnotationProperty
} from '@open-pencil/scene-graph/annotations'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { useAnnotationNames } from '@/app/editor/annotations/names'
import { useFormCommit } from '@/app/shell/commit-field'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppTextarea from '@/components/ui/input/AppTextarea.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

/**
 * A layer's note: its category, text, and pinned properties, kept here while it is written and
 * saved as one undo step once it closes. Keyed by the note, whose `index` is null for a new one.
 */
const { nodeId, index, disabled } = defineProps<{
  nodeId: string
  index: number | null
  disabled: boolean
}>()
const emit = defineEmits<{ close: [] }>()

/** A list's options cannot have an empty value. */
const NO_CATEGORY = 'none'

const store = useEditorStore()
const messages = useMessages('dev-mode')
const names = useAnnotationNames()

const saved = index === null ? undefined : store.graph.getNode(nodeId)?.annotations.at(index)
const text = ref(saved?.text ?? '')
const categoryId = ref(saved?.categoryId ?? NO_CATEGORY)
const properties = shallowRef<readonly AnnotationProperty[]>(saved?.properties ?? [])

const categoryOptions = useSceneComputed(() => [
  { value: NO_CATEGORY, label: messages.value.noCategory },
  ...store.annotationCategories().map((category) => ({
    value: category.id,
    label:
      category.preset === null
        ? annotationCategoryLabel(category)
        : names.value.categories[category.preset]
  }))
])

/** Each pinned property with the value the layer has now. */
const pinned = useSceneComputed(() => {
  const node = store.graph.getNode(nodeId)
  return properties.value.map((property) => ({
    property,
    name: names.value.properties[property],
    value: node ? annotationPropertyValue(store.graph, node, property) : null
  }))
})

const available = useSceneComputed(() => {
  const node = store.graph.getNode(nodeId)
  if (!node) return []
  return annotatableProperties(store.graph, node)
    .filter((property) => !properties.value.includes(property))
    .map((property) => ({ value: property, label: names.value.properties[property] }))
})

/** The "Add property" list holds no choice: picking one pins it. */
const added = computed<AnnotationProperty | ''>({
  get: (): AnnotationProperty | '' => '',
  set: (property: AnnotationProperty | '') => {
    if (property !== '') properties.value = [...properties.value, property]
  }
})

function unpin(property: AnnotationProperty) {
  properties.value = properties.value.filter((pin) => pin !== property)
}

let settled = false

function remove() {
  settled = true
  if (index !== null) store.removeAnnotation(nodeId, index)
  emit('close')
}

function save() {
  if (settled || disabled) return
  settled = true
  const values = {
    text: text.value,
    properties: [...properties.value],
    categoryId: categoryId.value === NO_CATEGORY ? null : categoryId.value
  }
  if (index === null) store.addAnnotation(nodeId, values)
  else store.updateAnnotation(nodeId, index, values)
}
onBeforeUnmount(save)
useFormCommit(() => {
  save()
  emit('close')
})
</script>

<template>
  <div class="flex items-center gap-1.5">
    <fieldset :disabled="disabled" class="contents">
      <AppSelect
        v-model="categoryId"
        :options="categoryOptions"
        :label="messages.category"
        :ui="{ trigger: 'min-w-0 flex-1' }"
        data-test-id="annotation-category"
      />
      <IconButton
        :label="messages.removeAnnotation"
        data-test-id="annotation-remove"
        @click="remove"
      >
        <icon-lucide-trash-2 class="size-3.5" aria-hidden="true" />
      </IconButton>
    </fieldset>
    <IconButton :label="messages.done" data-test-id="annotation-done" @click="emit('close')">
      <icon-lucide-check class="size-3.5" aria-hidden="true" />
    </IconButton>
  </div>
  <AppTextarea
    v-model="text"
    :rows="3"
    :disabled="disabled"
    :aria-label="messages.annotationText"
    :placeholder="messages.annotationPlaceholder"
    data-test-id="annotation-text"
  />
  <ul v-if="pinned.length > 0" class="flex flex-col gap-0.5">
    <li
      v-for="{ property, name, value } in pinned"
      :key="property"
      class="flex min-w-0 items-center gap-2 text-xs"
      :data-property="property"
    >
      <span class="shrink-0 text-muted">{{ name }}</span>
      <span class="min-w-0 flex-1 truncate text-end text-surface">{{ value ?? '—' }}</span>
      <IconButton
        :label="messages.removeProperty({ property: name })"
        :disabled="disabled"
        @click="unpin(property)"
      >
        <icon-lucide-minus class="size-3.5" aria-hidden="true" />
      </IconButton>
    </li>
  </ul>
  <AppSelect
    v-if="!disabled && available.length > 0"
    v-model="added"
    :options="available"
    :label="messages.addProperty"
  >
    <template #trigger>
      <AppButton class="w-full" variant="soft" data-test-id="annotation-add-property">
        <template #leading><icon-lucide-plus aria-hidden="true" /></template>
        {{ messages.addProperty }}
      </AppButton>
    </template>
  </AppSelect>
</template>
