<script setup lang="ts">
import { useLocalStorage } from '@vueuse/core'
import { tv } from 'tailwind-variants'
import { computed, ref, shallowRef } from 'vue'

import type { DocumentKind } from '@open-pencil/scene-graph'
import { errorMessage, isAbortError } from '@open-pencil/std/errors'
import { searchFold } from '@open-pencil/std/strings'
import { useDocumentWorkspace } from '@open-pencil/vue/document/workspace'
import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'
import { useMessages } from '@open-pencil/vue/i18n'

import { homeLocation } from '@/app/home/location'
import { useDateFormat } from '@/app/i18n/date'
import {
  activeStorageProviderID,
  readStoragePreferences,
  storagePreferencesComplete,
  storageProviderRegistry,
  type StorageDocument,
  type StorageLocation
} from '@/app/integrations/storage'
import { recentDocumentKind, type RecentDocument } from '@/app/recent-files'
import {
  matchingRecentFiles,
  openRecentDocument,
  useRecentFilesWorkspace
} from '@/app/recent-files/workspace'
import { useCredentialSettings } from '@/app/settings/credentials/preferences/use'
import { openSettingsDialog } from '@/app/settings/dialog'
import { createStoredDocument } from '@/app/storage/workspace/create'
import { activeStorageLocation, createStorageWorkspaceSource } from '@/app/storage/workspace/source'
import { openStorageDocumentInNewTab } from '@/app/tabs'
import { recoverable } from '@/app/tabs/recovery'
import DocumentDeleteDialog from '@/components/home/document/DocumentDeleteDialog.vue'
import DocumentEntry from '@/components/home/document/DocumentEntry.vue'
import { ofKind, type DocumentKindFilter } from '@/components/home/document/filter'
import HomeLayout from '@/components/home/HomeLayout.vue'
import RecentFilesSection from '@/components/home/recent/RecentFilesSection.vue'
import RecoverySection from '@/components/home/recovery/RecoverySection.vue'
import HomeSearchActions from '@/components/home/search/HomeSearchActions.vue'
import HomeLocationMenu from '@/components/home/sidebar/HomeLocationMenu.vue'
import HomeSidebar from '@/components/home/sidebar/HomeSidebar.vue'
import StartsSection from '@/components/home/starts/StartsSection.vue'
import TourOffer from '@/components/home/TourOffer.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import homePageTheme from '@/theme/home/page'

const emit = defineEmits<{ 'new-document': [kind: DocumentKind] }>()
const page = tv(homePageTheme)()
const { isTouch } = useViewportKind()
const storage = useMessages('storage')
const look = useMessages('look')
const files = useMessages('files')
const common = useMessages('common')
const settings = useMessages('settings')
const credentials = useMessages('credentials')
const view = useLocalStorage<'grid' | 'list'>('open-pencil:home-files-view', 'grid')
/** Which kind of file Home lists, as Figma's file filter picks; a file of unknown kind shows in all. */
const kindFilter = useLocalStorage<DocumentKindFilter>('open-pencil:home-files-kind', 'all')
const query = ref('')
const openError = ref<string | null>(null)
const storageConfigured = ref(storagePreferencesComplete(activeStorageProviderID.value))

/** A new document lands in the place Home shows: the bucket, or a local file. */
function newDocument(kind: DocumentKind) {
  const target = newDesignTarget.value
  if (target) void createStoredDocument(target.location, kind)
  else emit('new-document', kind)
}

const workspace = useRecentFilesWorkspace()

const documents = workspace.documents

const storageWorkspace = useDocumentWorkspace<StorageDocument>({
  source: createStorageWorkspaceSource((snapshot) => {
    storageConfigured.value = snapshot.configured
  }),
  refreshInterval: 60_000,
  previewConcurrency: 6
})
const storageDocuments = storageWorkspace.documents
const storageLocation = computed(() => activeStorageLocation())
const deletingStorageDocument = shallowRef<StorageDocument | null>(null)
function documentMenu(document: StorageDocument) {
  return {
    actions: files.value.documentActions({ name: document.name }),
    delete: files.value.deleteDocument
  }
}
const storageLoading = storageWorkspace.loading
// Paused credential access has its own fix, so the card offers it instead of the raw native error.
const credentialAccess = useCredentialSettings()
async function retryCredentialAccess() {
  await credentialAccess.retry()
  if (!credentialAccess.paused.value) await storageWorkspace.refresh()
}
const storageError = computed(() => {
  const error = storageWorkspace.error.value
  if (error == null) return null
  return errorMessage(error)
})
const storageDescription = computed(() => {
  const provider = storageProviderRegistry.get(activeStorageProviderID.value)
  const preferences = readStoragePreferences(activeStorageProviderID.value)
  const bucket = preferences.bucket?.trim()
  const endpoint = preferences.endpoint?.trim()
  let label = provider.label
  if (endpoint) {
    try {
      const hostname = new URL(endpoint).hostname
      if (hostname.endsWith('.r2.cloudflarestorage.com')) label = storage.value.providerR2
      else if (hostname.includes('amazonaws.com')) label = storage.value.providerAmazonS3
      else if (hostname.includes('backblazeb2.com')) label = storage.value.providerBackblaze
      else if (hostname) label = storage.value.providerS3
    } catch {
      label = provider.label
    }
  }
  return bucket ? `${label} · ${bucket}` : label
})
/** The storage bucket as the sidebar lists it, or a prompt to set it up. */
const sidebarStorage = computed(() => {
  if (!storageConfigured.value)
    return { label: storage.value.workspace, detail: settings.value.notConfigured }
  const bucket = readStoragePreferences(activeStorageProviderID.value).bucket?.trim()
  return { label: bucket || storage.value.workspace, detail: storageDescription.value }
})
/** Where New design creates, named on the button; a local file when this is null. */
const newDesignTarget = computed<{ location: StorageLocation; label: string } | null>(() => {
  if (homeLocation.value.kind === 'storage' && storageConfigured.value) {
    return {
      location: { providerId: activeStorageProviderID.value },
      label: sidebarStorage.value.label
    }
  }
  return null
})
const storagePreviewURL = storageWorkspace.previewURL
const vStoragePreview = storageWorkspace.previewDirective
const normalizedQuery = computed(() => searchFold(query.value.trim()))
const searchedRecentFiles = computed(() =>
  matchingRecentFiles(documents.value, normalizedQuery.value)
)
const filteredRecentFiles = computed(() =>
  searchedRecentFiles.value.filter((document) =>
    ofKind(recentDocumentKind(document), kindFilter.value)
  )
)
// Only Recent files offers the kind filter, so storage lists every kind.
const filteredStorageDocuments = computed(() =>
  storageDocuments.value.filter(
    (document) =>
      !normalizedQuery.value || searchFold(document.name).includes(normalizedQuery.value)
  )
)
const filteredRecoverable = computed(() =>
  recoverable.value.filter((snapshot) =>
    searchFold(snapshot.documentName).includes(normalizedQuery.value)
  )
)
// Recent files counts matches before its kind filter, so its kind control stays to switch kinds;
// storage has none to count while its first listing loads. Unsaved work shows in every place.
const noSearchMatches = computed(() => {
  if (!normalizedQuery.value || filteredRecoverable.value.length > 0) return false
  if (homeLocation.value.kind !== 'storage') return searchedRecentFiles.value.length === 0
  return (
    filteredStorageDocuments.value.length === 0 &&
    !(storageLoading.value && storageDocuments.value.length === 0)
  )
})

async function openRecent(document: RecentDocument): Promise<void> {
  openError.value = null
  try {
    // Before the storage list first loads, an empty list would hide the revision to check.
    const listed = storageWorkspace.lastRefreshedAt.value ? storageDocuments.value : undefined
    await openRecentDocument(document, listed)
  } catch (error) {
    if (isAbortError(error)) return
    openError.value = errorMessage(error)
  }
}

async function openStorageDocument(document: StorageDocument): Promise<void> {
  openError.value = null
  try {
    await openStorageDocumentInNewTab(document)
  } catch (error) {
    if (isAbortError(error)) return
    openError.value = errorMessage(error)
  }
}

const dates = useDateFormat()
/** A file's last change; a file that never reported one shows nothing. */
function formattedDate(updatedAt: string): string {
  return Date.parse(updatedAt) === 0 ? '' : dates.listed(updatedAt)
}
</script>

<template>
  <HomeLayout data-test-id="recent-files-home">
    <template #sidebar>
      <HomeSidebar
        :active="homeLocation"
        :storage="sidebarStorage"
        @select="homeLocation = $event"
        @storage-settings="openSettingsDialog('storage')"
        @settings="openSettingsDialog()"
      />
    </template>
    <HomeSearchActions v-model="query" @new-document="newDocument">
      <template #location>
        <HomeLocationMenu
          :active="homeLocation"
          :storage="sidebarStorage"
          @select="homeLocation = $event"
        />
      </template>
    </HomeSearchActions>

    <p v-if="openError" class="mb-4 text-xs text-error" role="alert">{{ openError }}</p>
    <TourOffer v-if="!normalizedQuery" />
    <!-- Unsaved work is this device's, so it shows in every place. -->
    <RecoverySection :view="view" :snapshots="filteredRecoverable" />
    <!-- A search is for finding files, so it leaves only those. -->
    <StartsSection
      v-if="!normalizedQuery"
      :destination="newDesignTarget?.label ?? null"
      @new-document="newDocument"
    />
    <p v-if="noSearchMatches" :class="page.empty()">
      {{ files.noMatchingFiles({ query: query.trim() }) }}
    </p>

    <RecentFilesSection
      v-if="!noSearchMatches && homeLocation.kind === 'recent'"
      v-model:view="view"
      v-model:kind="kindFilter"
      :workspace="workspace"
      :documents="filteredRecentFiles"
      :query="normalizedQuery"
      @open="openRecent"
    />

    <section v-if="homeLocation.kind === 'storage'">
      <div :class="page.header({ class: 'flex items-start gap-3' })">
        <div class="min-w-0">
          <h2 :class="page.title()">{{ storage.workspace }}</h2>
          <p :class="page.lead({ class: 'truncate sm:whitespace-normal' })">
            {{ storageDescription }}
          </p>
        </div>
        <div class="ms-auto flex shrink-0 items-center gap-2">
          <IconButton
            :label="common.refresh"
            :size="isTouch ? 'lg' : 'md'"
            @click="storageWorkspace.refresh"
          >
            <icon-lucide-refresh-cw class="size-3.5" />
          </IconButton>
          <IconButton
            :label="settings.title"
            :size="isTouch ? 'lg' : 'md'"
            @click="openSettingsDialog('storage')"
          >
            <icon-lucide-settings-2 class="size-3.5" />
          </IconButton>
        </div>
      </div>

      <p v-if="storageLoading && storageDocuments.length === 0" role="status" :class="page.empty()">
        {{ look.loadingFiles }}
      </p>

      <div
        v-else-if="storageError && storageDocuments.length === 0"
        class="px-1 py-6.5 text-sm"
        role="alert"
      >
        <template v-if="credentialAccess.paused.value">
          <p class="font-semibold text-error">{{ credentials.accessPaused }}</p>
          <AppButton
            variant="outline"
            class="mt-3"
            :loading="credentialAccess.busy.value"
            data-test-id="home-storage-retry-access"
            @click="retryCredentialAccess"
          >
            {{ credentials.retryAccess }}
          </AppButton>
        </template>
        <template v-else>
          <p class="font-semibold text-error">{{ storageError }}</p>
          <AppButton variant="outline" class="mt-3" @click="storageWorkspace.refresh">
            {{ common.refresh }}
          </AppButton>
        </template>
      </div>

      <div v-else-if="filteredStorageDocuments.length && view === 'grid'" :class="page.grid()">
        <DocumentEntry
          v-for="document in filteredStorageDocuments"
          :key="document.id"
          v-storage-preview="document.id"
          :name="document.name"
          :kind="document.kind"
          :metadata="formattedDate(document.updatedAt)"
          :previewURL="storagePreviewURL(document.id)"
          :menu="documentMenu(document)"
          @open="openStorageDocument(document)"
          @delete="deletingStorageDocument = document"
        />
      </div>

      <div v-else-if="filteredStorageDocuments.length" :class="page.list()">
        <DocumentEntry
          v-for="document in filteredStorageDocuments"
          :key="document.id"
          view="list"
          :name="document.name"
          :kind="document.kind"
          :metadata="formattedDate(document.updatedAt)"
          :menu="documentMenu(document)"
          @open="openStorageDocument(document)"
          @delete="deletingStorageDocument = document"
        />
      </div>

      <div v-else-if="!storageConfigured" :class="page.empty()">
        <p>{{ storage.notConfigured }}</p>
        <AppButton variant="outline" class="mt-3" @click="openSettingsDialog('storage')">
          {{ settings.title }}
        </AppButton>
      </div>

      <p v-else-if="!normalizedQuery" :class="page.empty()">
        {{ storage.emptyStorageWorkspace }}
      </p>
      <DocumentDeleteDialog
        v-model:document="deletingStorageDocument"
        :location="storageLocation"
      />
    </section>
  </HomeLayout>
</template>
