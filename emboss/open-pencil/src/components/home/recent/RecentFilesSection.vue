<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'
import { useMessages } from '@open-pencil/vue/i18n'

import { useDateFormat } from '@/app/i18n/date'
import { forgetRecentDocument, recentDocumentKind, type RecentDocument } from '@/app/recent-files'
import { recentFilesAvailable } from '@/app/recent-files/preferences'
import type { RecentFilesWorkspace } from '@/app/recent-files/workspace'
import DocumentEntry from '@/components/home/document/DocumentEntry.vue'
import type { DocumentKindFilter } from '@/components/home/document/filter'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import SegmentedControl from '@/components/ui/select/SegmentedControl.vue'
import type { AppSelectOption } from '@/components/ui/select/select'
import homePageTheme from '@/theme/home/page'

/** The recent files, as a grid or a list, with the files `documents` keeps of them. */
const { workspace, documents, query } = defineProps<{
  workspace: RecentFilesWorkspace
  documents: readonly RecentDocument[]
  query: string
}>()
const emit = defineEmits<{ open: [document: RecentDocument] }>()
const view = defineModel<'grid' | 'list'>('view', { required: true })
const kind = defineModel<DocumentKindFilter>('kind', { required: true })
const kindOptions = computed((): AppSelectOption<DocumentKindFilter>[] => [
  { value: 'all', label: files.value.allFiles },
  { value: 'design', label: files.value.createDesign },
  { value: 'board', label: files.value.createBoard },
  { value: 'slides', label: files.value.createSlides }
])
const libraryMessages = useMessages('panels/libraries')
const files = useMessages('files')
const emptyMessage = computed(() => {
  if (kind.value === 'board') return files.value.noRecentBoards
  return kind.value === 'slides' ? files.value.noRecentSlides : files.value.noRecentDesigns
})
const { isTouch } = useViewportKind()
const page = tv(homePageTheme)()
const dates = useDateFormat()
const previewURL = workspace.previewURL
const vWorkspacePreview = workspace.previewDirective
const listsOpenedFiles = recentFilesAvailable()
const hasRecentFiles = computed(() => workspace.documents.value.length > 0)

/** As Figma's Recents: a file leaves the list from its own menu; nothing clears all of it. */
function recentMenu(document: RecentDocument) {
  return {
    actions: files.value.documentActions({ name: document.name }),
    delete: files.value.removeFromRecent,
    destructive: false
  }
}

/** A file's last change; a file that never reported one shows nothing. */
function formattedDate(updatedAt: string): string {
  return Date.parse(updatedAt) === 0 ? '' : dates.listed(updatedAt)
}
</script>

<template>
  <section>
    <div
      :class="
        page.header({ class: 'grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-3 gap-y-2' })
      "
    >
      <div class="col-span-2 min-w-0 sm:col-span-1">
        <h1 :class="page.title()">{{ files.recentFiles }}</h1>
        <p :class="page.lead()">{{ files.recentFilesDescription }}</p>
      </div>
      <!-- Filtering and arranging nothing would only be noise before the first file. -->
      <div
        v-if="hasRecentFiles"
        class="col-span-2 flex items-center justify-end gap-2 sm:col-span-1"
      >
        <AppSelect
          v-model="kind"
          :label="files.fileKind"
          :options="kindOptions"
          class="w-28"
          data-test-id="home-files-kind"
        />
        <SegmentedControl
          v-model="view"
          required
          :label="files.recentFiles"
          :size="isTouch ? 'touch' : 'md'"
          :options="[
            { value: 'grid', label: libraryMessages.gridView },
            { value: 'list', label: libraryMessages.listView }
          ]"
        >
          <template #option="{ option }">
            <icon-lucide-layout-grid v-if="option.value === 'grid'" class="size-3.5" />
            <icon-lucide-list v-else class="size-3.5" />
          </template>
        </SegmentedControl>
      </div>
    </div>

    <div v-if="documents.length && view === 'grid'" :class="page.grid()">
      <DocumentEntry
        v-for="document in documents"
        :key="document.id"
        v-workspace-preview="document.id"
        :name="document.name"
        :kind="recentDocumentKind(document)"
        :metadata="formattedDate(document.updatedAt)"
        :previewURL="previewURL(document.id)"
        :menu="recentMenu(document)"
        @open="emit('open', document)"
        @delete="forgetRecentDocument(document.id)"
      />
    </div>

    <div v-else-if="documents.length" :class="page.list()">
      <DocumentEntry
        v-for="document in documents"
        :key="document.id"
        view="list"
        :name="document.name"
        :kind="recentDocumentKind(document)"
        :metadata="formattedDate(document.updatedAt)"
        :menu="recentMenu(document)"
        @open="emit('open', document)"
        @delete="forgetRecentDocument(document.id)"
      />
    </div>

    <div v-else-if="!query && !hasRecentFiles" :class="page.empty()">
      <p>{{ files.noRecentFiles }}</p>
      <!-- A browser tab remembers only workspace files. -->
      <p class="mt-1 text-xs">
        {{
          listsOpenedFiles
            ? files.noRecentFilesDescription
            : files.noRecentFilesWorkspaceDescription
        }}
      </p>
    </div>

    <!-- Recent files are all of another kind than the filter shows. -->
    <p v-else-if="!query" :class="page.empty()">
      {{ emptyMessage }}
    </p>

    <!-- The search matches files of another kind only. -->
    <p v-else :class="page.empty()">
      {{ files.noMatchingFiles({ query }) }}
    </p>
  </section>
</template>
