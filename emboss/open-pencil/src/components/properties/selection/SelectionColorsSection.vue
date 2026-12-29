<script setup lang="ts">
import { tv } from 'tailwind-variants'

import type { SelectionColor } from '@open-pencil/core'
import { colorToHexRaw } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { useSelectionColors } from '@open-pencil/vue/controls/selection-colors'
import { useMessages } from '@open-pencil/vue/i18n'

import { useSimpleSection } from '@/app/editor/simple'
import { paintColor } from '@/app/editor/simple/paint'
import ColorPicker from '@/components/ColorPicker/ColorPicker.vue'
import PaintField from '@/components/inputs/PaintField.vue'
import PaintValue from '@/components/properties/paint/PaintValue.vue'
import FillSwatchTrigger from '@/components/ui/paint/FillSwatchTrigger.vue'
import { solidFill } from '@/components/ui/paint/swatch-trigger'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import simplePaintTheme from '@/theme/simple/paint'

/** Figma's Selection colors: each colour in the selection, recoloured everywhere it is used. */
const selection = useSelectionColors()
const panels = useMessages('panels')
const messages = useMessages('simple')
const { short, extra } = useSimpleSection('selection-colors')
const simplePaint = tv(simplePaintTheme)()

/** The rows say the same words, so each is told from the next by its color. */
function rowName({ color }: SelectionColor) {
  return short.value
    ? messages.value.changeThisColour({ color: `#${colorToHexRaw(color)}` })
    : panels.value.selectionColors
}

/** The simple editor's picker has the row's opacity; the full one only recolors. */
function pick(index: number, entry: SelectionColor, picked: Color) {
  selection.replace(index, {
    color: { ...picked, a: 1 },
    opacity: short.value ? picked.a : entry.opacity
  })
}

function onPickerOpenChange(open: boolean) {
  if (open) selection.begin()
  else selection.finish()
}
</script>

<template>
  <PanelSection
    v-if="selection.shown.value"
    section="selection-colors"
    :label="short ? messages.coloursHere : panels.selectionColors"
    data-test-id="selection-colors"
  >
    <div class="flex flex-col gap-1.5">
      <PaintField
        v-for="(entry, index) in selection.colors.value"
        :key="index"
        :class="short ? simplePaint.field() : undefined"
        :opacity="extra(`opacity-${index}`, entry.opacity < 1) ? entry.opacity : undefined"
        :opacity-label="panels.opacity"
        @update:opacity="selection.replace(index, { color: entry.color, opacity: $event })"
      >
        <template #preview>
          <ColorPicker
            :color="short ? paintColor(entry) : entry.color"
            @update="pick(index, entry, $event)"
            @open-change="onPickerOpenChange"
          >
            <template #trigger>
              <FillSwatchTrigger
                :fill="solidFill(entry.color, entry.opacity)"
                :label="rowName(entry)"
              />
            </template>
          </ColorPicker>
        </template>
        <template #value>
          <span v-if="short" :class="simplePaint.word()" aria-hidden="true">
            {{ messages.changeColour }}
          </span>
          <PaintValue
            v-else
            :color="entry.color"
            :label="panels.selectionColors"
            @update="
              selection.replace(index, { color: { ...$event, a: 1 }, opacity: entry.opacity })
            "
          />
        </template>
      </PaintField>
    </div>
  </PanelSection>
</template>
