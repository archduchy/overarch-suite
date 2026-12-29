<script setup lang="ts">
import { useFileDialog } from '@vueuse/core'
import { computed, shallowRef, useTemplateRef } from 'vue'

import { MediaFileError } from '@open-pencil/core'
import type { Fill, VideoPlayback } from '@open-pencil/scene-graph'
import {
  IMPORTABLE_VIDEO_TYPES,
  isVideoFile,
  videoPlaybackOf,
  withVideo
} from '@open-pencil/scene-graph/media'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { notifyRejectedMedia } from '@/app/editor/clipboard/notifications'
import AppButton from '@/components/ui/button/AppButton.vue'
import { useImageDrop } from '@/components/ui/drop/useImageDrop'
import AppSwitch from '@/components/ui/toggle/AppSwitch.vue'

import ImageAdjustments from './ImageAdjustments.vue'
import MediaFraming from './MediaFraming.vue'
import { useImageFill } from './useImageFill'

const { fill, layerSize = null } = defineProps<{
  fill: Fill
  /** The layer the fill is on, which a new crop starts by covering, as Fill does. */
  layerSize?: { width: number; height: number } | null
}>()
const emit = defineEmits<{
  update: [fill: Fill]
  /** A chosen or dropped video, which arrives once it is read: the fill as it is then, with it. */
  video: [withVideo: () => Fill]
}>()

const store = useEditorStore()
const messages = useMessages('panels/pickers')

const { url: posterURL, size: posterSize } = useImageFill(() => fill.imageHash, { measure: true })

const { open: pickVideo, onChange: onFileChange } = useFileDialog({
  accept: [...IMPORTABLE_VIDEO_TYPES].join(','),
  multiple: false,
  reset: true
})

/** The file being read, so one chosen after it wins however long each takes. */
const reading = shallowRef<File | null>(null)

async function fillWithFile(file: File) {
  reading.value = file
  try {
    const { video, poster } = await store.storeVideo(file)
    if (reading.value === file) emit('video', () => withVideo(fill, video, poster))
  } catch (error) {
    if (!(error instanceof MediaFileError)) throw error
    notifyRejectedMedia([error])
  } finally {
    if (reading.value === file) reading.value = null
  }
}

onFileChange((files) => {
  const file = files?.[0]
  if (file) void fillWithFile(file)
})

const well = useTemplateRef<HTMLElement>('well')
const { dragging } = useImageDrop(well, {
  carries: 'video/',
  accepts: isVideoFile,
  onImages: ([file]) => {
    if (file) void fillWithFile(file)
  }
})

const playback = computed(() => videoPlaybackOf(fill))
const switches = computed(() => [
  { key: 'autoplay' as const, label: messages.value.videoAutoplay },
  { key: 'loop' as const, label: messages.value.videoLoop },
  { key: 'muted' as const, label: messages.value.videoMuted }
])

function setPlayback(changes: Partial<VideoPlayback>) {
  emit('update', { ...fill, videoPlayback: { ...fill.videoPlayback, ...changes } })
}
</script>

<template>
  <div class="space-y-2">
    <MediaFraming
      :fill
      :layer-size="layerSize"
      :image-size="posterSize"
      @update="emit('update', $event)"
    />
    <!-- As the image fill's well: the still frame, with its action in the middle. -->
    <div
      ref="well"
      class="group relative flex aspect-square items-center justify-center overflow-hidden rounded border border-border bg-panel-secondary data-[dragging]:border-accent"
      :data-empty="posterURL ? undefined : ''"
      :data-dragging="dragging ? '' : undefined"
      :aria-busy="reading !== null"
      data-test-id="fill-picker-video-well"
    >
      <img
        v-if="posterURL"
        :src="posterURL"
        alt=""
        class="max-h-full max-w-full object-contain"
        data-test-id="fill-picker-video-poster"
      />
      <div
        class="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100 group-data-[empty]:bg-transparent group-data-[empty]:opacity-100 has-[:focus-visible]:opacity-100 motion-reduce:transition-none"
      >
        <AppButton
          size="sm"
          variant="outline"
          class="w-32 bg-panel"
          :disabled="reading !== null"
          data-test-id="fill-picker-choose-video"
          @click="pickVideo()"
        >
          <template #leading><icon-lucide-upload class="size-3" /></template>
          {{ fill.videoHash ? messages.replaceImage : messages.chooseVideo }}
        </AppButton>
      </div>
    </div>
    <div v-if="fill.videoHash" class="space-y-1">
      <label
        v-for="{ key, label } in switches"
        :key
        class="flex h-6 items-center justify-between text-xs text-surface"
      >
        {{ label }}
        <AppSwitch
          :model-value="playback[key]"
          :label
          :data-property="`video-${key}`"
          @update:model-value="setPlayback({ [key]: $event })"
        />
      </label>
    </div>
    <ImageAdjustments :fill @update="emit('update', $event)" />
  </div>
</template>
