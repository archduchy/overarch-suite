<script setup lang="ts">
import { computed } from 'vue'

import type { BlendMode } from '@open-pencil/scene-graph'
import { POINT_COUNT_RANGE } from '@open-pencil/scene-graph/polygon'
import { MIXED } from '@open-pencil/vue/controls/node-props'
import { useVariableModes } from '@open-pencil/vue/controls/variable-modes'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'
import { AppearanceControlsRoot } from '@open-pencil/vue/primitives/AppearanceControls'

import { useEditorStore } from '@/app/editor/active-store'
import { useSimpleSection } from '@/app/editor/simple'
import NumberField from '@/components/inputs/NumberField.vue'
import { useBlendModeGroups } from '@/components/properties/blend-mode/use'
import VariableNumberField from '@/components/properties/VariableNumberField.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelGrid from '@/components/ui/panel/PanelGrid.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

import AppearanceArcFields from './appearance/AppearanceArcFields.vue'
import AppearanceCornerSmoothingField from './appearance/AppearanceCornerSmoothingField.vue'
import VariableBoundRow from './binding/VariableBoundRow.vue'
import PropertyBoundField from './component-properties/PropertyBoundField.vue'
import VariableModeMenu from './variable-modes/VariableModeMenu.vue'
import VariableModeRows from './variable-modes/VariableModeRows.vue'
import VisibilityControl from './visibility/VisibilityControl.vue'

const panels = useMessages('panels')
const simpleMessages = useMessages('simple')
const store = useEditorStore()
const { simple, short, extra } = useSimpleSection('appearance')
const radiusLabel = computed(() =>
  simple.value ? simpleMessages.value.corners : panels.value.radius
)
const setsModes = useSceneComputed(() =>
  store.getSelectedNodes().some((node) => Object.keys(node.variableModes).length > 0)
)
const hasArc = useSceneComputed(() =>
  store.getSelectedNodes().some((node) => node.arcData !== null)
)
const variableModes = useVariableModes()
type BlendModeSelectValue = BlendMode | 'MIXED'

const baseBlendModeGroups = useBlendModeGroups(true)

function blendModeGroups(value: BlendMode | typeof MIXED) {
  return value === MIXED
    ? [
        { options: [{ value: 'MIXED' as const, label: panels.value.mixed }] },
        ...baseBlendModeGroups.value
      ]
    : baseBlendModeGroups.value
}

function showsBlend(value: BlendMode | typeof MIXED) {
  return extra('blend', value !== 'PASS_THROUGH' && value !== 'NORMAL')
}

function showsSmoothing(percent: number | typeof MIXED) {
  return extra('smoothing', percent !== 0)
}

/** The simple panel puts the corners beside the opacity while neither brings a second field. */
function sideBySide(
  blend: BlendMode | typeof MIXED,
  smoothing: number | typeof MIXED,
  splitCorners: boolean
) {
  return short.value && !showsBlend(blend) && !showsSmoothing(smoothing) && !splitCorners
}
</script>

<template>
  <AppearanceControlsRoot
    v-slot="{
      node,
      isMulti,
      active,
      hasCornerRadius,
      cornerRadiusDisabled,
      splitsCorners,
      hasPointCount,
      hasStarRatio,
      pointCount,
      starRatioPercent,
      showIndependentCorners,
      cornerRadiusValue,
      cornerRadiusBindingPaths,
      cornerSmoothingPercent,
      opacityPercent,
      blendModeValue,
      visibilityState,
      actions
    }"
  >
    <PanelSection
      v-if="active"
      section="appearance"
      :label="simple ? simpleMessages.look : panels.appearance"
    >
      <template #actions>
        <VariableModeMenu
          v-if="extra('modes', setsModes)"
          :choices="variableModes.choices.value"
          @set="variableModes.setMode"
        />
        <VisibilityControl
          :node-id="node && !isMulti ? node.id : undefined"
          :visibility="visibilityState"
          @toggle="actions.toggleVisibility"
        />
      </template>
      <PropertyBoundField field="VISIBLE" />
      <VariableBoundRow
        v-if="node && !isMulti"
        :node-id="node.id"
        field="VISIBLE"
        :label="panels.layerVisibility"
      />

      <!-- Every row shares two equal columns and the button column at its end, as Figma's do,
           so fields line up whichever rows a selection shows. -->
      <div
        :class="
          sideBySide(blendModeValue, cornerSmoothingPercent, showIndependentCorners)
            ? 'grid grid-cols-2 gap-1.5'
            : undefined
        "
      >
        <PanelGrid
          :columns="
            sideBySide(blendModeValue, cornerSmoothingPercent, showIndependentCorners) ? 1 : 2
          "
        >
          <!-- Blend mode takes its own line: half of a 240 px panel cuts "Pass through" off. -->
          <PanelFieldGroup
            v-if="showsBlend(blendModeValue)"
            :label="panels.blendMode"
            class="col-span-2"
            data-test-id="blend-mode"
          >
            <AppSelect
              :model-value="blendModeValue === MIXED ? 'MIXED' : blendModeValue"
              class="w-full"
              :label="panels.blendMode"
              :groups="blendModeGroups(blendModeValue)"
              @update:model-value="
                (value: BlendModeSelectValue) => value !== 'MIXED' && actions.setBlendMode(value)
              "
            />
          </PanelFieldGroup>

          <PanelFieldGroup :label="panels.opacity" data-test-id="opacity">
            <VariableNumberField
              v-if="node && !isMulti"
              suffix="%"
              :aria-label="panels.opacity"
              :model-value="opacityPercent"
              :min="0"
              :max="100"
              :node-id="node.id"
              binding-path="opacity"
              @update:model-value="actions.updateProp('opacity', $event / 100)"
              @commit="(v: number, p: number) => actions.commitProp('opacity', v / 100, p / 100)"
            >
              <template #icon>
                <icon-lucide-blend class="size-3" />
              </template>
            </VariableNumberField>
            <NumberField
              v-else
              suffix="%"
              data-property="opacity"
              :aria-label="panels.opacity"
              :model-value="opacityPercent"
              :min="0"
              :max="100"
              @update:model-value="actions.updateProp('opacity', $event / 100)"
              @commit="(v: number, p: number) => actions.commitProp('opacity', v / 100, p / 100)"
            >
              <template #icon>
                <icon-lucide-blend class="size-3" />
              </template>
            </NumberField>
          </PanelFieldGroup>
          <template
            v-if="!sideBySide(blendModeValue, cornerSmoothingPercent, showIndependentCorners)"
            #actions
          />
        </PanelGrid>

        <PanelGrid
          v-if="hasCornerRadius && !showIndependentCorners"
          :columns="sideBySide(blendModeValue, cornerSmoothingPercent, false) ? 1 : 2"
          :class="sideBySide(blendModeValue, cornerSmoothingPercent, false) ? undefined : 'mt-1.5'"
        >
          <PanelFieldGroup :label="radiusLabel" data-test-id="corner-radius">
            <VariableNumberField
              v-if="node && !isMulti"
              :aria-label="radiusLabel"
              :model-value="cornerRadiusValue"
              :min="0"
              :node-id="node.id"
              binding-path="cornerRadius"
              :binding-paths="cornerRadiusBindingPaths"
              @update:model-value="actions.updateUniformRadius"
              @commit="actions.commitUniformRadius"
            >
              <template #icon>
                <icon-lucide-square-round-corner class="size-3" />
              </template>
            </VariableNumberField>
            <NumberField
              v-else
              data-property="cornerRadius"
              :aria-label="radiusLabel"
              :model-value="cornerRadiusValue"
              :disabled="cornerRadiusDisabled"
              :min="0"
              @update:model-value="actions.updateUniformRadius"
              @commit="actions.commitUniformRadius"
            >
              <template #icon>
                <icon-lucide-square-round-corner class="size-3" />
              </template>
            </NumberField>
          </PanelFieldGroup>
          <!-- Smoothing beside the radius, as Opacity sits beside Blend mode. Figma hides it in a
             popover behind split corners, where it went unseen. -->
          <AppearanceCornerSmoothingField
            v-if="showsSmoothing(cornerSmoothingPercent)"
            :percent="cornerSmoothingPercent"
            :disabled="cornerRadiusDisabled"
            @update="actions.updateCornerProp('cornerSmoothing', $event / 100)"
            @commit="(v, p) => actions.commitCornerProp('cornerSmoothing', v / 100, p / 100)"
          />
          <template v-if="!sideBySide(blendModeValue, cornerSmoothingPercent, false)" #actions>
            <IconButton
              v-if="splitsCorners && !short"
              :label="panels.independentCornerRadii"
              size="xs"
              :active="showIndependentCorners"
              :disabled="cornerRadiusDisabled"
              @click="actions.toggleIndependentCorners"
            >
              <icon-lucide-square-round-corner class="size-3" />
            </IconButton>
          </template>
        </PanelGrid>

        <PanelFieldGroup
          v-else-if="hasCornerRadius && !isMulti && node"
          :label="radiusLabel"
          data-test-id="corner-radius"
          class="mt-1.5"
        >
          <PanelGrid :columns="2" class="[&>[data-slot=actions]]:self-start" data-corner-grid>
            <VariableNumberField
              :aria-label="panels.topLeftRadius"
              :model-value="node.topLeftRadius"
              :min="0"
              :node-id="node.id"
              binding-path="topLeftRadius"
              @update:model-value="actions.updateCornerProp('topLeftRadius', $event)"
              @commit="(v: number, p: number) => actions.commitCornerProp('topLeftRadius', v, p)"
            >
              <template #icon
                ><icon-lucide-square-round-corner class="size-3 -rotate-90"
              /></template>
            </VariableNumberField>
            <VariableNumberField
              :aria-label="panels.topRightRadius"
              :model-value="node.topRightRadius"
              :min="0"
              :node-id="node.id"
              binding-path="topRightRadius"
              @update:model-value="actions.updateCornerProp('topRightRadius', $event)"
              @commit="(v: number, p: number) => actions.commitCornerProp('topRightRadius', v, p)"
            >
              <template #icon><icon-lucide-square-round-corner class="size-3" /></template>
            </VariableNumberField>
            <VariableNumberField
              :aria-label="panels.bottomLeftRadius"
              :model-value="node.bottomLeftRadius"
              :min="0"
              :node-id="node.id"
              binding-path="bottomLeftRadius"
              @update:model-value="actions.updateCornerProp('bottomLeftRadius', $event)"
              @commit="(v: number, p: number) => actions.commitCornerProp('bottomLeftRadius', v, p)"
            >
              <template #icon
                ><icon-lucide-square-round-corner class="size-3 rotate-180"
              /></template>
            </VariableNumberField>
            <VariableNumberField
              :aria-label="panels.bottomRightRadius"
              :model-value="node.bottomRightRadius"
              :min="0"
              :node-id="node.id"
              binding-path="bottomRightRadius"
              @update:model-value="actions.updateCornerProp('bottomRightRadius', $event)"
              @commit="
                (v: number, p: number) => actions.commitCornerProp('bottomRightRadius', v, p)
              "
            >
              <template #icon
                ><icon-lucide-square-round-corner class="size-3 rotate-90"
              /></template>
            </VariableNumberField>
            <!-- Under the split corners, in the column the radius takes. -->
            <AppearanceCornerSmoothingField
              v-if="showsSmoothing(cornerSmoothingPercent)"
              :percent="cornerSmoothingPercent"
              @update="actions.updateCornerProp('cornerSmoothing', $event / 100)"
              @commit="(v, p) => actions.commitCornerProp('cornerSmoothing', v / 100, p / 100)"
            />
            <template #actions>
              <IconButton
                :label="panels.independentCornerRadii"
                size="xs"
                active
                @click="actions.toggleIndependentCorners"
              >
                <icon-lucide-square-round-corner class="size-3" />
              </IconButton>
            </template>
          </PanelGrid>
        </PanelFieldGroup>
      </div>

      <PanelGrid v-if="hasPointCount" :columns="2" class="mt-1.5">
        <PanelFieldGroup :label="panels.pointCount">
          <NumberField
            :model-value="pointCount"
            :min="POINT_COUNT_RANGE.min"
            :max="POINT_COUNT_RANGE.max"
            :aria-label="panels.pointCount"
            data-property="pointCount"
            @update:model-value="actions.updateProp('pointCount', Math.round($event))"
            @commit="(v: number, p: number) => actions.commitProp('pointCount', Math.round(v), p)"
          >
            <template #icon>
              <icon-lucide-asterisk class="size-3" />
            </template>
          </NumberField>
        </PanelFieldGroup>
        <PanelFieldGroup v-if="hasStarRatio" :label="panels.starRatio">
          <NumberField
            suffix="%"
            :model-value="starRatioPercent"
            :min="0"
            :max="100"
            :step="0.1"
            :aria-label="panels.starRatio"
            data-property="starInnerRadius"
            @update:model-value="actions.updateProp('starInnerRadius', $event / 100)"
            @commit="
              (v: number, p: number) => actions.commitProp('starInnerRadius', v / 100, p / 100)
            "
          >
            <template #icon>
              <icon-lucide-star class="size-3" />
            </template>
          </NumberField>
        </PanelFieldGroup>
        <template #actions />
      </PanelGrid>

      <AppearanceArcFields v-if="extra('arc', hasArc)" />

      <VariableModeRows :choices="variableModes.applied.value" @set="variableModes.setMode" />
    </PanelSection>
  </AppearanceControlsRoot>
</template>
