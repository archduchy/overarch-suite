<script setup lang="ts">
import { useFileDialog } from '@vueuse/core'
import { useTemplateRef } from 'vue'

import { checkMediaFileSize, MediaFileError } from '@open-pencil/core'
import type { StockPhotoResult } from '@open-pencil/core/tools'
import type { Fill } from '@open-pencil/scene-graph'
import { withImage } from '@open-pencil/scene-graph/media'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { notifyRejectedMedia } from '@/app/editor/clipboard/notifications'
import { downloadPhoto } from '@/app/editor/photos/download'
import type { PhotoService } from '@/app/editor/photos/search'
import { toast } from '@/app/shell/ui'
import PhotoPicker from '@/components/photo-picker/PhotoPicker.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import { useImageDrop } from '@/components/ui/drop/useImageDrop'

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
  /**
   * A chosen, dropped, or downloaded image, which arrives once it is read: the fill with it, built
   * from the fill as it is when the image is applied.
   */
  image: [withImage: () => Fill]
}>()

/** What changes the image's look, in place of its adjustments. */
defineSlots<{ look?(): unknown }>()

const store = useEditorStore()
const pickerMessages = useMessages('panels/pickers')
const { url: imagePreviewURL, size: imageSize } = useImageFill(() => fill.imageHash, {
  measure: true
})

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

const { open: pickImage, onChange: onFileChange } = useFileDialog({
  accept: IMAGE_TYPES.join(','),
  multiple: false
})

function fillWith(bytes: Uint8Array) {
  const hash = store.storeImage(bytes)
  emit('image', () => withImage(fill, hash, bytes))
}

async function fillWithFile(file: File) {
  try {
    checkMediaFileSize(file)
  } catch (error) {
    if (!(error instanceof MediaFileError)) throw error
    notifyRejectedMedia([error])
    return
  }
  fillWith(new Uint8Array(await file.arrayBuffer()))
}

onFileChange((files) => {
  const file = files?.[0]
  if (file) void fillWithFile(file)
})

// An image dropped on the well fills as one chosen with the button does; with several, the first.
const well = useTemplateRef<HTMLElement>('well')
const { dragging } = useImageDrop(well, {
  accepts: (file) => IMAGE_TYPES.includes(file.type),
  onImages: ([file]) => {
    if (file) void fillWithFile(file)
  }
})

async function fillWithPhoto(photo: StockPhotoResult, service: PhotoService) {
  try {
    fillWith((await downloadPhoto(service, photo)).bytes)
  } catch {
    toast.error(pickerMessages.value.insertPhotoFailed)
  }
}
</script>

<template>
  <div class="space-y-2">
    <MediaFraming
      :fill
      :layer-size="layerSize"
      :image-size="imageSize"
      @update="emit('update', $event)"
    />
    <!--
      As Figma's image fill: its framing above, then the image, with its actions in the middle. With no image they show at
      once; over an image they show on hover or when the keyboard reaches them.
    -->
    <div
      ref="well"
      class="group relative flex aspect-square items-center justify-center overflow-hidden rounded border border-border bg-panel-secondary data-[dragging]:border-accent"
      :data-empty="imagePreviewURL ? undefined : ''"
      :data-dragging="dragging ? '' : undefined"
      data-test-id="fill-picker-image-well"
    >
      <img
        v-if="imagePreviewURL"
        :src="imagePreviewURL"
        alt=""
        class="max-h-full max-w-full object-contain"
      />
      <div
        class="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/45 opacity-0 transition-opacity group-hover:opacity-100 group-data-[empty]:bg-transparent group-data-[empty]:opacity-100 has-[:focus-visible]:opacity-100 motion-reduce:transition-none"
      >
        <AppButton
          size="sm"
          variant="outline"
          class="w-32 bg-panel"
          data-test-id="fill-picker-choose-image"
          @click="pickImage()"
        >
          <template #leading><icon-lucide-upload class="size-3" /></template>
          {{ fill.imageHash ? pickerMessages.replaceImage : pickerMessages.chooseImage }}
        </AppButton>
        <PhotoPicker :heading="pickerMessages.stockPhoto" @select="fillWithPhoto">
          <template #trigger>
            <AppButton
              size="sm"
              variant="outline"
              class="w-32 bg-panel"
              data-test-id="fill-picker-stock-photo"
            >
              <template #leading><icon-lucide-image-plus class="size-3" /></template>
              {{ pickerMessages.stockPhoto }}
            </AppButton>
          </template>
        </PhotoPicker>
      </div>
    </div>
    <slot name="look">
      <ImageAdjustments :fill @update="emit('update', $event)" />
    </slot>
  </div>
</template>
