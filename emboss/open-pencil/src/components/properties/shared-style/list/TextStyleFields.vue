<script setup lang="ts">
import { computed } from 'vue'

import type { TextCase } from '@open-pencil/scene-graph'
import { MIXED, type MixedValue } from '@open-pencil/vue/controls/node-props'
import { useMessages } from '@open-pencil/vue/i18n'
import { TypographyControlsRoot } from '@open-pencil/vue/primitives/TypographyControls'

import { loadFont } from '@/app/editor/fonts'
import FontPicker from '@/components/font-picker/FontPicker.vue'
import NumberField from '@/components/inputs/NumberField.vue'
import FontBindingField from '@/components/properties/typography/FontBindingField.vue'
import LetterSpacingField from '@/components/properties/typography/LetterSpacingField.vue'
import LineHeightField from '@/components/properties/typography/LineHeightField.vue'
import VariableNumberField from '@/components/properties/VariableNumberField.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelGrid from '@/components/ui/panel/PanelGrid.vue'
import PanelToolbar from '@/components/ui/panel/PanelToolbar.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

/** What a text style sets: the panel's typography without what belongs to a text of its own. */
const panels = useMessages('panels')
const menu = useMessages('menu')
const fontLoader = { load: loadFont }
const caseOptions = computed(() => [
  { value: 'ORIGINAL', label: panels.value.textCaseOriginal },
  { value: 'UPPER', label: panels.value.textCaseUpper },
  { value: 'LOWER', label: panels.value.textCaseLower },
  { value: 'TITLE', label: panels.value.textCaseTitle }
])

function picked<T>(value: MixedValue<T>): T | '' {
  return value === MIXED ? '' : value
}
</script>

<template>
  <TypographyControlsRoot v-slot="ctx" :font-loader="fontLoader">
    <div v-if="ctx.node.value" class="flex flex-col gap-3 px-3 py-2">
      <PanelFieldGroup :label="panels.fontFamily">
        <FontBindingField
          field="fontFamily"
          :node-ids="[ctx.node.value.id]"
          :value="picked(ctx.merged('fontFamily'))"
        >
          <FontPicker
            :model-value="picked(ctx.merged('fontFamily'))"
            :label="panels.fontFamily"
            @select="ctx.actions.setFamily"
          />
        </FontBindingField>
      </PanelFieldGroup>
      <PanelGrid :columns="2">
        <PanelFieldGroup :label="panels.fontWeight">
          <FontBindingField
            field="fontStyle"
            :node-ids="[ctx.node.value.id]"
            :value="picked(ctx.faceName.value)"
          >
            <AppSelect
              :label="panels.fontWeight"
              :model-value="picked(ctx.faceName.value)"
              :options="ctx.faces.value"
              @update:model-value="ctx.actions.setFace(String($event))"
            />
          </FontBindingField>
        </PanelFieldGroup>
        <PanelFieldGroup :label="panels.fontSize">
          <VariableNumberField
            :model-value="ctx.merged('fontSize')"
            :aria-label="panels.fontSize"
            :min="1"
            :max="1000"
            :node-id="ctx.node.value.id"
            binding-path="fontSize"
            @update:model-value="ctx.actions.updateProp('fontSize', $event)"
            @commit="(v: number, p: number) => ctx.actions.commitProp('fontSize', v, p)"
          />
        </PanelFieldGroup>
        <PanelFieldGroup :label="panels.lineHeight">
          <LineHeightField
            :nodes="ctx.nodes.value"
            @update="ctx.actions.updateProp('lineHeight', $event)"
            @commit="(v, p) => ctx.actions.commitProp('lineHeight', v, p)"
            @cancel="ctx.actions.cancelProp('lineHeight')"
          />
        </PanelFieldGroup>
        <PanelFieldGroup :label="panels.letterSpacing">
          <LetterSpacingField
            :nodes="ctx.nodes.value"
            @update="ctx.actions.updateProp('letterSpacing', $event)"
            @commit="(v, p) => ctx.actions.commitProp('letterSpacing', v, p)"
            @cancel="ctx.actions.cancelProp('letterSpacing')"
          />
        </PanelFieldGroup>
        <PanelFieldGroup :label="panels.textCase">
          <AppSelect
            :label="panels.textCase"
            :model-value="picked(ctx.merged('textCase'))"
            :options="caseOptions"
            @update:model-value="ctx.actions.setTextCase($event as TextCase)"
          />
        </PanelFieldGroup>
        <PanelFieldGroup :label="panels.paragraphSpacing">
          <NumberField
            :model-value="ctx.paragraphSpacing('paragraphSpacing')"
            :aria-label="panels.paragraphSpacing"
            :min="0"
            data-property="paragraph-spacing"
            @update:model-value="
              ctx.actions.previewParagraphSpacing('paragraphSpacing', Math.max(0, $event))
            "
            @commit="
              (value: number) =>
                ctx.actions.setParagraphSpacing('paragraphSpacing', Math.max(0, value))
            "
          />
        </PanelFieldGroup>
      </PanelGrid>
      <PanelToolbar :label="panels.textFormatting">
        <IconButton
          :label="menu.underline"
          size="xs"
          :active="ctx.activeFormatting.value.includes('underline')"
          @click="ctx.actions.toggleDecoration('UNDERLINE')"
        >
          <icon-lucide-underline class="size-3.5" />
        </IconButton>
        <IconButton
          :label="menu.strikethrough"
          size="xs"
          :active="ctx.activeFormatting.value.includes('strikethrough')"
          @click="ctx.actions.toggleDecoration('STRIKETHROUGH')"
        >
          <icon-lucide-strikethrough class="size-3.5" />
        </IconButton>
      </PanelToolbar>
    </div>
  </TypographyControlsRoot>
</template>
