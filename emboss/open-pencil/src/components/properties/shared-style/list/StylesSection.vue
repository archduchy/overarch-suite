<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuTrigger
} from 'reka-ui'
import {
  computed,
  nextTick,
  ref,
  shallowRef,
  useTemplateRef,
  type ComponentPublicInstance
} from 'vue'

import { renamedLeaf, resolveEditorProfile, styleFolder, styleLeafName } from '@open-pencil/core'
import type { SceneNode, SharedStyleType } from '@open-pencil/scene-graph'
import { localStylesByType } from '@open-pencil/scene-graph/shared-styles'
import { useInlineRename } from '@open-pencil/vue/editor/inline-rename'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'
import { useFlatReorderDrag } from '@open-pencil/vue/shared/drag'

import { useEditorStore } from '@/app/editor/active-store'
import { STYLE_TYPES, styleFolderPaths, stylesByFolder } from '@/app/editor/styles/list'
import StyleEditPopover from '@/components/properties/shared-style/list/StyleEditPopover.vue'
import StyleListMenu from '@/components/properties/shared-style/list/StyleListMenu.vue'
import StyleNameInput from '@/components/properties/shared-style/list/StyleNameInput.vue'
import StylePreview from '@/components/properties/shared-style/list/StylePreview.vue'
import StyleCreatePopover from '@/components/properties/shared-style/StyleCreatePopover.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppDropdownMenuRoot from '@/components/ui/menu/AppDropdownMenuRoot.vue'
import { menuItem, useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'
import Tip from '@/components/ui/overlay/Tip.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'

/** The document's own styles by type and folder, with nothing selected, as Figma lists them. */
const store = useEditorStore()
const messages = useMessages('panels/styles')
const variables = useMessages('variables/panel')
const panels = useMessages('panels')
const menu = useMenuUI({ content: 'min-w-44' })
const item = menuItem({ justify: 'start' })
const list = useTemplateRef<HTMLElement>('list')
const header = useTemplateRef<HTMLElement>('header')

/** Longer lists start with their folders closed, as Figma's do. */
const OPEN_FOLDERS_UP_TO = 40

const editable = computed(() => resolveEditorProfile(store.state).edits)
const typeLabels = computed<Record<SharedStyleType, string>>(() => ({
  TEXT: messages.value.textStyles,
  FILL: messages.value.colorStyles,
  EFFECT: messages.value.effectStyles,
  GRID: messages.value.gridStyles
}))
const createLabels = computed<Record<SharedStyleType, string>>(() => ({
  TEXT: messages.value.createTextStyle,
  FILL: messages.value.createColorStyle,
  EFFECT: messages.value.createEffectStyle,
  GRID: messages.value.createGridStyle
}))

// The graph changes its layers in place, so rows get copies that differ once a style does.
const sections = useSceneComputed(() => {
  const styles = localStylesByType(store.graph)
  return STYLE_TYPES.filter((type) => styles[type].length > 0).map((type) => ({
    type,
    count: styles[type].length,
    folders: stylesByFolder(styles[type].map((style) => ({ ...style })))
  }))
})
const styles = computed(
  () =>
    new Map(
      sections.value.flatMap((section) =>
        section.folders.flatMap((folder) => folder.styles.map((style) => [style.id, style]))
      )
    )
)
const styleIdOf = (style: SceneNode) => style.source.id ?? ''

/** Folders opened or closed by hand, by type and path. */
const toggled = ref(new Set<string>())
const folderKey = (type: SharedStyleType, path: string) => `${type}:${path}`
function folderOpen(type: SharedStyleType, path: string, count: number): boolean {
  return path === '' || toggled.value.has(folderKey(type, path)) !== count <= OPEN_FOLDERS_UP_TO
}
function toggleFolder(type: SharedStyleType, path: string) {
  const key = folderKey(type, path)
  if (!toggled.value.delete(key)) toggled.value.add(key)
}

/** The style or folder the menu is for: the one under the pointer when it opened. */
type MenuTarget =
  | { kind: 'style'; id: string }
  | { kind: 'folder'; type: SharedStyleType; path: string; styleIds: string[] }
const menuTarget = shallowRef<MenuTarget | null>(null)
const menuStyle = computed(() =>
  menuTarget.value?.kind === 'style' ? styles.value.get(menuTarget.value.id) : undefined
)
const moveFolders = computed(() => {
  const section = sections.value.find(({ type }) => type === menuStyle.value?.sharedStyleType)
  const all = section?.folders.flatMap((folder) => folder.styles) ?? []
  const current = styleFolder(menuStyle.value?.name ?? '')
  return ['', ...styleFolderPaths(all)].filter((folder) => folder !== current)
})
/** What the menu asked for; it runs once the menu has closed, so focus stays where it goes. */
let afterMenu: (() => void) | null = null
function onMenuClosed(event: Event) {
  if (!afterMenu) return
  event.preventDefault()
  afterMenu()
  afterMenu = null
}

const rows = new Map<string, HTMLElement>()
const editingId = ref<string | null>(null)
const editOpen = ref(false)
const edited = computed(() => (editingId.value ? styles.value.get(editingId.value) : undefined))
const editAnchor = shallowRef<HTMLElement | null>(null)

function edit(id: string) {
  editAnchor.value = rows.get(id) ?? list.value ?? header.value
  editingId.value = id
  editOpen.value = true
}

function commitName(id: string, name: string) {
  const style = styles.value.get(id)
  if (style) {
    // The list shows the name without its folders, so a rename there keeps them.
    store.renameStyle(styleIdOf(style), renamedLeaf(style.name, name))
    return
  }
  const type = STYLE_TYPES.find((candidate) => id.startsWith(`${candidate}:`))
  if (type) store.renameStyleFolder(type, id.slice(type.length + 1), name)
}
const rename = useInlineRename<string>(commitName, { enabled: () => editable.value })

function renameTarget() {
  const target = menuTarget.value
  if (!target) return
  afterMenu = () => {
    if (target.kind === 'folder') {
      rename.start(folderKey(target.type, target.path), target.path)
      return
    }
    const style = styles.value.get(target.id)
    if (style) rename.start(target.id, styleLeafName(style.name))
  }
}

function duplicateTarget() {
  const style = menuStyle.value
  if (style)
    store.duplicateStyle(styleIdOf(style), variables.value.duplicateName({ name: style.name }))
}

function moveTarget(folder: string) {
  const style = menuStyle.value
  if (!style) return
  const name = styleLeafName(style.name)
  store.renameStyle(styleIdOf(style), folder ? `${folder}/${name}` : name)
}

function removeTarget() {
  const target = menuTarget.value
  if (target?.kind === 'folder') store.deleteStyles(target.styleIds)
  else if (menuStyle.value) store.deleteStyles([styleIdOf(menuStyle.value)])
}

/** The styles of a folder and of the folders in it. */
function folderTarget(type: SharedStyleType, path: string): MenuTarget {
  const section = sections.value.find((candidate) => candidate.type === type)
  const styleIds = (section?.folders ?? [])
    .filter((folder) => `${folder.path}/`.startsWith(`${path}/`))
    .flatMap((folder) => folder.styles.map(styleIdOf))
  return { kind: 'folder', type, path, styleIds }
}

const reorder = useFlatReorderDrag<{ id: string }>({
  items: () => [...styles.value.values()],
  operations: (sourceId, targetId) => {
    const same =
      editable.value &&
      styles.value.get(sourceId)?.sharedStyleType === styles.value.get(targetId)?.sharedStyleType
    return { 'reorder-before': same, 'reorder-after': same }
  },
  onPlace: (sourceId, targetId, side) => {
    const source = styles.value.get(sourceId)
    const target = styles.value.get(targetId)
    if (source && target) store.moveStyle(styleIdOf(source), styleIdOf(target), side)
  }
})
function setupRow(element: Element | ComponentPublicInstance | null, id: string) {
  const row = element instanceof HTMLElement ? element : null
  if (row) rows.set(id, row)
  else rows.delete(id)
  reorder.setupItem(row, () => ({ id }))
}
function dropPosition(id: string) {
  if (reorder.instructionTargetId.value !== id) return undefined
  return reorder.instruction.value?.operation === 'reorder-before' ? 'before' : 'after'
}

const creatingType = ref<SharedStyleType | null>(null)
const createOpen = ref(false)
/** Set by the menu item; the popover opens once the menu has closed and returned focus. */
const createRequested = ref(false)
function requestCreate(type: SharedStyleType) {
  creatingType.value = type
  createRequested.value = true
}
function openCreateAfterMenu(event: Event) {
  if (!createRequested.value) return
  event.preventDefault()
  createRequested.value = false
  createOpen.value = true
}
/** A style made here starts with its type's default values, which its editor then opens on. */
async function create(name: string, description: string) {
  const type = creatingType.value
  if (!type) return
  const kind = type === 'FILL' ? 'fill' : (type.toLowerCase() as 'text' | 'effect' | 'grid')
  const styleId = store.createStyle({ kind, name, description })
  const style = styleId ? store.graph.getSharedStyleNode(styleId, type) : undefined
  if (!style) return
  // Its row is there to open beside once the list has drawn it.
  await nextTick()
  edit(style.id)
}

/** A text style's size and line height, which Figma shows after its name. */
function textMetrics(style: SceneNode): string | null {
  if (style.sharedStyleType !== 'TEXT') return null
  const { lineHeight } = style
  const height = lineHeight
    ? `${Number(lineHeight.value.toFixed(2))}${lineHeight.unit === 'PERCENT' ? '%' : ''}`
    : panels.value.auto
  return `${Number(style.fontSize.toFixed(2))}/${height}`
}
</script>

<template>
  <PanelSection
    section="styles"
    :label="messages.localStyles"
    :empty="sections.length === 0"
    data-test-id="styles-section"
  >
    <template v-if="editable" #actions>
      <div ref="header" class="flex">
        <AppDropdownMenuRoot>
          <DropdownMenuTrigger as-child>
            <IconButton :label="messages.createStyle" data-test-id="styles-add">
              <icon-lucide-plus class="size-3.5" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuPortal>
            <DropdownMenuContent
              side="bottom"
              align="end"
              :side-offset="4"
              :class="menu.content"
              @close-auto-focus="openCreateAfterMenu"
            >
              <MenuScrollArea>
                <DropdownMenuItem
                  v-for="type in STYLE_TYPES"
                  :key="type"
                  :class="item"
                  :data-style-type="type"
                  @select="requestCreate(type)"
                >
                  <icon-lucide-type v-if="type === 'TEXT'" :class="menu.icon" />
                  <icon-lucide-palette v-else-if="type === 'FILL'" :class="menu.icon" />
                  <icon-lucide-sparkles v-else-if="type === 'EFFECT'" :class="menu.icon" />
                  <icon-lucide-layout-grid v-else :class="menu.icon" />
                  {{ createLabels[type] }}
                </DropdownMenuItem>
              </MenuScrollArea>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </AppDropdownMenuRoot>
      </div>
    </template>

    <p v-if="sections.length === 0" class="mt-1 text-2xs text-muted">
      {{ messages.noLocalStyles }}
    </p>
    <StyleListMenu
      v-else
      :disabled="!editable"
      :target="menuTarget?.kind"
      :folders="moveFolders"
      @edit="afterMenu = () => menuTarget?.kind === 'style' && edit(menuTarget.id)"
      @rename="renameTarget"
      @duplicate="duplicateTarget"
      @move-to-folder="moveTarget"
      @remove="removeTarget"
      @closed="onMenuClosed"
    >
      <div ref="list" class="-mx-1.5 flex flex-col">
        <div
          v-for="section in sections"
          :key="section.type"
          role="group"
          :aria-label="typeLabels[section.type]"
          class="flex flex-col"
        >
          <span class="px-1.5 pt-2 pb-1 text-2xs text-muted" @contextmenu.prevent.stop>{{
            typeLabels[section.type]
          }}</span>
          <template v-for="folder in section.folders" :key="folder.path">
            <div
              v-if="folder.path"
              class="flex h-7 items-center gap-1 rounded px-1.5 hover:bg-hover"
              :data-style-folder="folder.path"
              @contextmenu="menuTarget = folderTarget(section.type, folder.path)"
            >
              <StyleNameInput
                v-if="rename.editingId.value === folderKey(section.type, folder.path)"
                :id="folderKey(section.type, folder.path)"
                :name="folder.path"
                :label="messages.styleFolderName"
                :rename="rename"
              />
              <button
                v-else
                type="button"
                class="flex min-w-0 flex-1 items-center gap-1 text-start text-2xs text-muted"
                :aria-expanded="folderOpen(section.type, folder.path, section.count)"
                @click="toggleFolder(section.type, folder.path)"
              >
                <icon-lucide-chevron-down
                  v-if="folderOpen(section.type, folder.path, section.count)"
                  class="size-3 shrink-0"
                />
                <icon-lucide-chevron-right
                  v-else
                  data-direction="reading"
                  class="size-3 shrink-0"
                />
                <span class="truncate">{{ folder.path }}</span>
              </button>
            </div>
            <template v-if="folderOpen(section.type, folder.path, section.count)">
              <div
                v-for="style in folder.styles"
                :key="style.id"
                :ref="(element) => setupRow(element, style.id)"
                class="relative flex h-7 items-center gap-2 rounded px-1.5 hover:bg-hover data-[dragging]:opacity-50 data-[editing]:bg-hover"
                :class="folder.path && 'ps-5'"
                :data-style-row="style.name"
                :data-dragging="reorder.draggingId.value === style.id || undefined"
                :data-editing="(editOpen && editingId === style.id) || undefined"
                @contextmenu="menuTarget = { kind: 'style', id: style.id }"
              >
                <div
                  v-if="dropPosition(style.id)"
                  class="pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-accent"
                  :class="dropPosition(style.id) === 'before' ? 'top-0' : 'bottom-0'"
                />
                <StylePreview :style-node="style" />
                <StyleNameInput
                  v-if="rename.editingId.value === style.id"
                  :id="style.id"
                  :name="styleLeafName(style.name)"
                  :label="messages.styleName"
                  :rename="rename"
                />
                <Tip v-else :label="style.symbolDescription" :disabled="!style.symbolDescription">
                  <button
                    type="button"
                    class="flex min-w-0 flex-1 items-center gap-1 text-start text-xs"
                    :disabled="!editable"
                    @click="edit(style.id)"
                  >
                    <span class="truncate text-surface">{{ styleLeafName(style.name) }}</span>
                    <span v-if="textMetrics(style)" class="shrink-0 text-muted"
                      >· {{ textMetrics(style) }}</span
                    >
                  </button>
                </Tip>
              </div>
            </template>
          </template>
        </div>
      </div>
    </StyleListMenu>

    <StyleCreatePopover
      v-model:open="createOpen"
      :reference="header"
      :heading="creatingType ? createLabels[creatingType] : messages.createStyle"
      @create="create"
    />
    <StyleEditPopover
      v-if="edited"
      v-model:open="editOpen"
      :style-node="edited"
      :reference="editAnchor"
    />
  </PanelSection>
</template>
