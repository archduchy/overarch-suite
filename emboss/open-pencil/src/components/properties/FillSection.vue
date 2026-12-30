<script setup lang="ts">
import { tv } from 'tailwind-variants'

import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { colorToHexRaw } from '@open-pencil/scene-graph/color'
import { meshOfPaint } from '@open-pencil/scene-graph/mesh'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { shaderOfPaint } from '@open-pencil/scene-graph/shaders'
import { useColorBindingProvider } from '@open-pencil/vue/controls/binding-provider'
import { useFillControls } from '@open-pencil/vue/controls/fill'
import { useOkHCL } from '@open-pencil/vue/controls/okhcl'
import { useMessages } from '@open-pencil/vue/i18n'
import {
  BindableValueRoot,
  type BindableValueActions
} from '@open-pencil/vue/primitives/BindableValue'
import { fillCategory } from '@open-pencil/vue/primitives/Fill'

import { useEditorStore } from '@/app/editor/active-store'
import { useSimpleSection } from '@/app/editor/simple'
import { paintKind, usePaintKindNames } from '@/app/editor/simple/kinds'
import { drawnOpacity, withDrawnOpacity } from '@/app/editor/simple/paint'
import { useBlendModeGroups } from '@/components/blend-mode/groups'
import FillPicker from '@/components/fill-picker/FillPicker.vue'
import { useShaderHandlePress } from '@/components/fill-picker/shader/shader-edit'
import PaintField from '@/components/inputs/PaintField.vue'
import VariableBindingPicker from '@/components/properties/binding/VariableBindingPicker.vue'
import { commitDiscretePropertyListChange } from '@/components/properties/blend-mode/use'
import { fillLabel } from '@/components/properties/fill-label'
import PropertyItemRow from '@/components/properties/item-list/PropertyItemRow.vue'
import {
  applyPaintMutation,
  cancelPaintMutation,
  commitPaintMutation,
  paintBindingTargets
} from '@/components/properties/paint/binding'
import DeletedVariableMark from '@/components/properties/paint/DeletedVariableMark.vue'
import { useGradientEditing } from '@/components/properties/paint/edit/gradient'
import { useMeshEditing } from '@/components/properties/paint/edit/mesh'
import { createFillOkhclAdapter } from '@/components/properties/paint/okhcl'
import PaintValue from '@/components/properties/paint/PaintValue.vue'
import PropertyListRoot from '@/components/properties/PropertyListRoot.vue'
import SharedStyleSelect from '@/components/properties/shared-style/SharedStyleSelect.vue'
import { useAppliedStyle } from '@/components/properties/shared-style/useAppliedStyle'
import IconButton from '@/components/ui/button/IconButton.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import simplePaintTheme from '@/theme/simple/paint'

const fillCtx = useFillControls()
const { styled } = useAppliedStyle('fill')
const store = useEditorStore()
const okhcl = useOkHCL()
const gradients = useGradientEditing()
const meshes = useMeshEditing()
const pressesShaderHandle = useShaderHandlePress()

/**
 * Opening a paint's picker shows its gradient or mesh handles on the canvas; closing commits the
 * edit.
 */
function onPickerOpenChange(
  nodeIds: readonly string[],
  index: number,
  open: boolean,
  binding: BindableValueActions<Color>
) {
  gradients.setOpen(gradients.target(nodeIds, 'fills', index), open)
  meshes.setOpen(meshes.target(nodeIds, 'fills', index), open)
  if (!open) commitPaintMutation(binding)
}
const colorProvider = useColorBindingProvider()
const panels = useMessages('panels')
const simpleMessages = useMessages('simple')
const { simple, short, extra } = useSimpleSection('fill')
const simplePaint = tv(simplePaintTheme)()
const kindNames = usePaintKindNames()

/** The words a fill goes by in the simple panel, where its colour's number is in the picker. */
function paintWords(node: SceneNode | null, fill: Fill): string {
  if (fill.type === 'SOLID') return simpleMessages.value.changeColour
  if (fillShader(node, fill)) return kindNames.value.shader
  if (fillMesh(node, fill)) return kindNames.value.mesh
  return kindNames.value[paintKind(fillCategory(fill))]
}

/**
 * Whether the simple panel gives the fill the opacity it is drawn at in a text, which counts the
 * color's own too. A variable's color keeps the paint's alone: its opacity is not the paint's.
 */
function fillsText(nodeIds: readonly string[], fill: Fill, bindingId: string | undefined) {
  if (!short.value || fill.type !== 'SOLID' || bindingId) return false
  return nodeIds.length > 0 && nodeIds.every((id) => store.graph.getNode(id)?.type === 'TEXT')
}

function rowOpacity(index: number, fill: Fill, text: boolean) {
  const opacity = drawnOpacity(fill, text)
  return extra(`opacity-${index}`, opacity < 1) ? opacity : undefined
}
const common = useMessages('common')
const blendModeGroups = useBlendModeGroups()

/** The shader a fill of the layer the panel shows draws, if it draws one. */
function fillShader(node: SceneNode | null, fill: Fill) {
  return node ? shaderOfPaint(node, fill) : null
}

/** The mesh a fill of the layer the panel shows draws, if it draws one. */
function fillMesh(node: SceneNode | null, fill: Fill) {
  return node ? meshOfPaint(node, fill) : null
}

/** A press on a gradient's, mesh's, or shader's handles leaves the picker open. */
function pressesHandle(event: PointerEvent) {
  return gradients.pressesHandle(event) || meshes.pressesHandle(event) || pressesShaderHandle(event)
}

function displayFill(fill: Fill, resolvedColor: Color | undefined): Fill {
  return fill.type === 'SOLID' && resolvedColor ? { ...fill, color: resolvedColor } : fill
}

function updatePickerFill(
  binding: BindableValueActions<Color>,
  flush: () => void,
  nextFill: Fill,
  update: (fill: Fill) => void
) {
  applyPaintMutation(binding, flush, () => update(nextFill))
}

/**
 * A shader or mesh joins the picker's paint edit, so a drag in its colour is one step. It
 * replaces the paint, so a binding that refuses the edit, such as an unresolved one, does not
 * stop it: the shader or mesh is then written as a step of its own.
 */
function updateDrawnPaint(
  binding: BindableValueActions<Color>,
  flush: () => void,
  write: () => void
) {
  if (!applyPaintMutation(binding, flush, write)) write()
}

function updateSolidColor(
  binding: BindableValueActions<Color>,
  flush: () => void,
  fill: Fill,
  color: Color,
  update: (fill: Fill) => void
) {
  if (fill.type !== 'SOLID') return
  if (applyPaintMutation(binding, flush, () => update({ ...fill, color })))
    commitPaintMutation(binding)
}
</script>

<template>
  <PropertyListRoot
    v-slot="{ items, isMixed, activeNode, selectedNodeIds, flush, actions }"
    prop-key="fills"
    :label="simple ? simpleMessages.colour : panels.fill"
  >
    <PanelSection
      section="fill"
      :label="simple ? simpleMessages.colour : panels.fill"
      :empty="!styled && !isMixed && items.length === 0"
    >
      <template #actions>
        <SharedStyleSelect v-if="!short" kind="fill" :label="panels.fillStyle" place="header" />
        <!-- A style holds the paints, so none is added until it is detached. -->
        <IconButton
          v-if="!styled || isMixed"
          :label="simple ? simpleMessages.addColour : panels.addFill"
          @click="actions.add({ ...fillCtx.defaultFill })"
        >
          <icon-lucide-plus class="size-3.5" />
        </IconButton>
      </template>

      <SharedStyleSelect kind="fill" :label="panels.fillStyle" place="body" />

      <p v-if="isMixed" class="text-2xs text-muted">
        {{ short ? simpleMessages.mixedColours : panels.mixedFillsHelp }}
      </p>

      <!-- A layer with a style shows the style in place of its paints, as in Figma. -->
      <div
        v-for="(fill, index) in styled ? [] : items"
        :key="`${index}:${fill.visible ? 'visible' : 'hidden'}`"
      >
        <PropertyItemRow
          class="items-start"
          prop-key="fills"
          :index="index"
          :visibility-label="panels.toggleVisibility"
          :remove-label="panels.removeFill"
        >
          <BindableValueRoot
            v-slot="binding"
            :provider="colorProvider"
            :targets="paintBindingTargets(selectedNodeIds, 'fills', index)"
            :value="fill.color"
            batch-label="Change fill color"
          >
            <PaintField
              :class="[
                'w-full flex-none',
                short && !binding.bindingId ? simplePaint.field() : undefined
              ]"
              :opacity="
                rowOpacity(index, fill, fillsText(selectedNodeIds, fill, binding.bindingId))
              "
              :opacity-label="panels.opacity"
              @update:opacity="
                actions.patch(
                  index,
                  withDrawnOpacity(
                    fill,
                    $event,
                    fillsText(selectedNodeIds, fill, binding.bindingId)
                  )
                )
              "
            >
              <template #preview>
                <DeletedVariableMark
                  v-if="binding.variable?.deleted"
                  :label="panels.variableDeleted"
                />
                <FillPicker
                  v-else
                  :label="short ? paintWords(activeNode, fill) : undefined"
                  :simple="short"
                  :text="fillsText(selectedNodeIds, fill, binding.bindingId)"
                  :fill="displayFill(fill, binding.resolvedValue)"
                  :okhcl="
                    createFillOkhclAdapter(okhcl, activeNode, index, (update) =>
                      applyPaintMutation(binding.actions, flush, update)
                    )
                  "
                  :shader="fillShader(activeNode, fill)"
                  :shader-target="{ list: 'fills', index }"
                  :mesh="fillMesh(activeNode, fill)"
                  :layer-size="selectedNodeIds.length === 1 ? activeNode : null"
                  :keep-open="pressesHandle"
                  :mesh-point="meshes.point(meshes.target(selectedNodeIds, 'fills', index))"
                  @update:mesh-point="
                    meshes.setPoint(meshes.target(selectedNodeIds, 'fills', index), $event)
                  "
                  :mesh-mirror="meshes.mirror(meshes.target(selectedNodeIds, 'fills', index))"
                  @update:mesh-mirror="
                    meshes.setMirror(meshes.target(selectedNodeIds, 'fills', index), $event)
                  "
                  :active-stop="gradients.stop(gradients.target(selectedNodeIds, 'fills', index))"
                  @update:active-stop="
                    gradients.setStop(gradients.target(selectedNodeIds, 'fills', index), $event)
                  "
                  @update="
                    updatePickerFill(binding.actions, flush, $event, (next) =>
                      actions.update(index, next)
                    )
                  "
                  @update-shader="
                    updateDrawnPaint(binding.actions, flush, () =>
                      store.setShaderPaint(selectedNodeIds, 'fills', index, $event)
                    )
                  "
                  @update-mesh="
                    updateDrawnPaint(binding.actions, flush, () =>
                      store.setMeshPaint(selectedNodeIds, 'fills', index, $event)
                    )
                  "
                  @open-change="onPickerOpenChange(selectedNodeIds, index, $event, binding.actions)"
                  @commit="commitPaintMutation(binding.actions)"
                  @cancel="cancelPaintMutation(binding.actions)"
                />
              </template>

              <template #value>
                <span
                  v-if="short && !binding.bindingId"
                  :class="simplePaint.word()"
                  aria-hidden="true"
                >
                  {{ paintWords(activeNode, fill) }}
                </span>
                <PaintValue
                  v-else-if="fill.type === 'SOLID'"
                  :color="fill.color"
                  :resolved-color="binding.resolvedValue"
                  :variable-name="binding.variable?.name ?? binding.bindingId"
                  :unavailable-label="
                    binding.state === 'unresolved' ? panels.unresolvedVariable : undefined
                  "
                  :label="panels.fill"
                  @update="
                    updateSolidColor(binding.actions, flush, fill, $event, (next) =>
                      actions.update(index, next)
                    )
                  "
                />
                <span v-else class="min-w-0 flex-1 truncate font-mono text-xs text-surface">
                  {{
                    fillLabel(
                      fill,
                      undefined,
                      fillShader(activeNode, fill),
                      fillMesh(activeNode, fill)
                    )
                  }}
                </span>
              </template>

              <template v-if="fill.type === 'SOLID' && (!short || binding.bindingId)" #binding>
                <VariableBindingPicker
                  :trigger-label="panels.applyVariable"
                  :search-placeholder="common.search"
                  :empty-label="panels.noVariablesFound"
                  :detach-label="panels.detachVariable"
                  :create-label="
                    panels.createColorVariable({ value: `#${colorToHexRaw(fill.color)}` })
                  "
                  :create-name-placeholder="panels.variableName"
                  :create-submit-label="panels.create"
                />
              </template>
            </PaintField>
          </BindableValueRoot>

          <template
            v-if="extra(`blend-${index}`, (fill.blendMode ?? 'NORMAL') !== 'NORMAL')"
            #details
          >
            <PanelFieldGroup :label="panels.blendMode">
              <AppSelect
                :model-value="fill.blendMode ?? 'NORMAL'"
                :groups="blendModeGroups"
                :label="panels.blendMode"
                data-property="fill-blend-mode"
                @update:model-value="
                  commitDiscretePropertyListChange(flush, () =>
                    actions.patch(index, { blendMode: $event as Fill['blendMode'] })
                  )
                "
              />
            </PanelFieldGroup>
          </template>
        </PropertyItemRow>
      </div>
    </PanelSection>
  </PropertyListRoot>
</template>
