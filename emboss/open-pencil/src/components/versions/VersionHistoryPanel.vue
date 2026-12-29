<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from 'reka-ui'
import { computed, onMounted, shallowRef, useTemplateRef } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import {
  canRestoreVersions,
  deleteVersion,
  duplicateVersion,
  restoreVersion
} from '@/app/document/versions/actions'
import {
  closeVersionHistory,
  openVersionDialog,
  previewVersion,
  showCurrentVersion,
  versionHistoryOf
} from '@/app/document/versions/history'
import { VersionStorageFullError } from '@/app/document/versions/keep'
import { useVersionList } from '@/app/document/versions/list'
import { automaticVersionProblem } from '@/app/document/versions/session'
import type { DocumentVersion } from '@/app/document/versions/types'
import { useEditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'
import { formatStorageBytes } from '@/app/storage/format-bytes'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppConfirmationDialog from '@/components/ui/dialog/AppConfirmationDialog.vue'
import AppDropdownMenuCheckboxItem from '@/components/ui/menu/AppDropdownMenuCheckboxItem.vue'
import AppDropdownMenuRoot from '@/components/ui/menu/AppDropdownMenuRoot.vue'
import { useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'
import { useHeldContent } from '@/components/ui/overlay/held'
import PanelHeader from '@/components/ui/panel/PanelHeader.vue'

import { useVersionTitle } from './title'
import { versionHistoryUI } from './ui'
import VersionListItem from './VersionListItem.vue'

/**
 * Version history, taking the right sidebar as in Figma: Current version first, then the
 * document's versions, newest first. Choosing one shows it read-only in place of the document.
 */
const shown = useEditorStore()
const t = useMessages('panels/versions')
const ui = versionHistoryUI()
const menuCls = useMenuUI({ content: 'min-w-52', item: 'justify-start gap-2' })

const list = useVersionList(shown)
const { document, versions, size, loading, failed, showAutomatic, openMenu, deleting } = list
const listElement = useTemplateRef<HTMLUListElement>('listElement')
// Choosing a version remounts the panel; it opens where the list was scrolled.
onMounted(() => {
  if (listElement.value) listElement.value.scrollTop = list.scrollTop.value
})
function setMenuOpen(menu: string, open: boolean) {
  if (open) openMenu.value = menu
  else if (openMenu.value === menu) openMenu.value = null
}
function rememberScroll() {
  list.scrollTop.value = listElement.value?.scrollTop ?? 0
}
const selectedId = computed(() => versionHistoryOf(shown)?.preview?.version.id ?? null)
const canRestore = computed(() => canRestoreVersions(shown))
/** Two actions at once, such as two restores, would each act on what the other changes. */
const busy = shallowRef(false)

const status = computed(() => {
  if (failed.value) return t.value.versionsFailed
  const problem = automaticVersionProblem(document)
  if (problem === 'full') return t.value.automaticVersionsFull
  if (problem === 'failed') return t.value.automaticVersionsFailed
  if (loading.value || versions.value.length > 0) return null
  return showAutomatic.value ? t.value.noVersions : t.value.noNamedVersions
})

const titleOf = useVersionTitle()
const titledByTime = (version: DocumentVersion) =>
  version.name === null && version.reason === 'edited'

async function select(version: DocumentVersion) {
  const before = versionHistoryOf(document)
  // Already on show or opening, which said so or will.
  if (before?.opening === version.id) return
  if (before?.preview?.version.id === version.id) return previewVersion(shown, version)
  await previewVersion(shown, version)
  const history = versionHistoryOf(document)
  if (history?.failed) toast.error(t.value.versionOpenFailed)
  else if (history?.preview?.version.id === version.id) {
    toast.info(t.value.viewingVersion({ name: titleOf(version) }))
  }
}

async function run(action: () => Promise<unknown>, failedMessage: string) {
  if (busy.value) return
  busy.value = true
  try {
    await action()
  } catch (error) {
    console.warn('[Versions] A version history action failed:', error)
    const full = error instanceof VersionStorageFullError
    toast.error(full ? `${failedMessage} ${t.value.versionStorageFull}` : failedMessage)
  } finally {
    busy.value = false
  }
}

const restore = (version: DocumentVersion) =>
  run(async () => {
    const name = titleOf(version)
    await restoreVersion(shown, version)
    toast.info(t.value.versionRestored({ name }))
  }, t.value.versionRestoreFailed)

const duplicate = (version: DocumentVersion) =>
  run(
    () =>
      duplicateVersion(
        document,
        version,
        t.value.versionCopyName({ name: document.state.documentName })
      ),
    t.value.versionDuplicateFailed
  )

const heldDeleting = useHeldContent(deleting)
const confirming = computed({
  get: () => deleting.value !== null,
  set: (open) => {
    if (!open) deleting.value = null
  }
})

function remove() {
  const version = deleting.value
  if (!version) return
  void run(async () => {
    await deleteVersion(version)
    // The deleted version may be the one on show, which can't be opened again.
    if (versionHistoryOf(document)?.preview?.version.id === version.id) showCurrentVersion(document)
  }, t.value.versionDeleteFailed)
}
</script>

<template>
  <section :class="ui.panel()" :aria-label="t.versionHistory" data-slot="version-history">
    <PanelHeader>
      <template #icon><icon-lucide-history class="size-3.5" /></template>
      {{ t.versionHistory }}
      <template #actions>
        <AppDropdownMenuRoot
          :modal="false"
          :open="openMenu === 'filter'"
          @update:open="setMenuOpen('filter', $event)"
        >
          <DropdownMenuTrigger as-child>
            <IconButton :label="t.versionFilter" :active="!showAutomatic">
              <icon-lucide-list-filter class="size-3.5" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuPortal>
            <DropdownMenuContent :class="menuCls.content" align="end" :side-offset="4">
              <MenuScrollArea>
                <AppDropdownMenuCheckboxItem v-model="showAutomatic">
                  {{ t.showAutosaveVersions }}
                </AppDropdownMenuCheckboxItem>
              </MenuScrollArea>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </AppDropdownMenuRoot>
        <IconButton :label="t.addToVersionHistory" @click="openVersionDialog(shown)">
          <icon-lucide-plus class="size-3.5" />
        </IconButton>
        <IconButton :label="t.closeVersionHistory" @click="closeVersionHistory(shown)">
          <icon-lucide-x class="size-3.5" />
        </IconButton>
      </template>
    </PanelHeader>

    <ul
      ref="listElement"
      :class="ui.list()"
      :aria-label="t.versionHistory"
      @scroll="rememberScroll"
    >
      <VersionListItem
        :label="t.currentVersion"
        ring
        :selected="selectedId === null"
        :last="versions.length === 0"
        @select="showCurrentVersion(shown)"
      />
      <VersionListItem
        v-for="(version, index) in versions"
        :key="version.id"
        :label="titleOf(version)"
        :description="version.description"
        :at="titledByTime(version) ? null : version.createdAt"
        :ring="version.name !== null"
        :selected="selectedId === version.id"
        :last="index === versions.length - 1"
        @select="select(version)"
      >
        <template #actions>
          <AppDropdownMenuRoot
            :modal="false"
            :open="openMenu === version.id"
            @update:open="setMenuOpen(version.id, $event)"
          >
            <DropdownMenuTrigger as-child>
              <IconButton :label="t.versionOptions">
                <icon-lucide-ellipsis class="size-3.5" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuPortal>
              <DropdownMenuContent :class="menuCls.content" align="end" :side-offset="4">
                <MenuScrollArea>
                  <DropdownMenuItem
                    :class="menuCls.item"
                    @select="openVersionDialog(shown, version)"
                  >
                    {{ version.name === null ? t.nameVersion : t.editVersionInfo }}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    v-if="canRestore"
                    :class="menuCls.item"
                    :disabled="busy"
                    @select="restore(version)"
                  >
                    {{ t.restoreVersion }}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    :class="menuCls.item"
                    :disabled="busy"
                    @select="duplicate(version)"
                  >
                    {{ t.duplicateVersion }}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator :class="menuCls.separator" />
                  <DropdownMenuItem
                    :class="menuCls.item"
                    :disabled="busy"
                    @select="deleting = version"
                  >
                    {{ t.deleteVersion }}
                  </DropdownMenuItem>
                </MenuScrollArea>
              </DropdownMenuContent>
            </DropdownMenuPortal>
          </AppDropdownMenuRoot>
        </template>
      </VersionListItem>
    </ul>
    <p v-if="status" :class="ui.status()" role="status">{{ status }}</p>
    <p v-if="size > 0" :class="ui.size()">
      {{ t.versionsOnThisComputer({ size: formatStorageBytes(size) }) }}
    </p>
    <AppConfirmationDialog
      v-model:open="confirming"
      :heading="t.deleteVersionHeading"
      :description="t.deleteVersionDescription({ name: heldDeleting ? titleOf(heldDeleting) : '' })"
      :confirm-label="t.deleteVersion"
      tone="danger"
      @confirm="remove"
    />
  </section>
</template>
