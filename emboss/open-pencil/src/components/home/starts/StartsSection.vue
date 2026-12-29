<script setup lang="ts">
/** The ready-made starts on Home, above the person’s own files. */
import { RovingFocusGroup, RovingFocusItem } from 'reka-ui'
import { useId, useTemplateRef } from 'vue'

import type { DocumentKind } from '@open-pencil/scene-graph'
import { focusStyles } from '@open-pencil/theme'
import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'
import { useMessages } from '@open-pencil/vue/i18n'

import { STARTS, startPreviewPath } from '@/app/starts/list'
import { startOpener } from '@/app/starts/open'
import { DOCUMENT_KIND_ICONS } from '@/components/document/kinds'
import AppButton from '@/components/ui/button/AppButton.vue'
import { useScrollOverflow } from '@/components/ui/list/useScrollOverflow'
import Tip from '@/components/ui/overlay/Tip.vue'

import StartCard from './StartCard.vue'

const { destination = null } = defineProps<{
  /** The place an empty document is created in, when it is not a local file. */
  destination?: string | null
}>()
const emit = defineEmits<{ 'new-document': [kind: DocumentKind] }>()

const SMALL_CHOICES = [
  { kind: 'board', label: 'whiteboard' },
  { kind: 'slides', label: 'slides' }
] as const satisfies ReadonlyArray<{ kind: DocumentKind; label: string }>

const starts = useMessages('starts')
const files = useMessages('files')
/** A phone's header has the three empty documents already (`HomeSearchActions.vue`). */
const { isMobile, isTouch } = useViewportKind()
const headingId = useId()

const row = useTemplateRef<HTMLElement>('row')
const { overflowStart, overflowEnd, scrollTowardHidden } = useScrollOverflow(row)
/**
 * Brings a card reached by keyboard clear of the faded edges. Not for a click: the row would move
 * from under the pointer.
 */
function reveal({ target }: FocusEvent) {
  if (target instanceof HTMLElement && target.matches(':focus-visible'))
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

const open = startOpener()
</script>

<template>
  <section class="mb-7.5" :aria-labelledby="headingId" data-test-id="home-starts">
    <div class="mb-3 flex items-center gap-2.5">
      <h2
        :id="headingId"
        class="min-w-0 flex-1 truncate text-[1.0625rem] font-semibold tracking-[-0.015em]"
      >
        {{ starts.title }}
      </h2>
      <template v-if="!isMobile">
        <Tip
          v-for="choice in SMALL_CHOICES"
          :key="choice.kind"
          :label="destination ? files.createIn({ place: destination }) : ''"
          :disabled="!destination"
          side="bottom"
        >
          <AppButton
            :size="isTouch ? 'lg' : 'md'"
            variant="ghost"
            :data-test-id="`home-new-${choice.kind}`"
            @click="emit('new-document', choice.kind)"
          >
            <template #leading>
              <component :is="DOCUMENT_KIND_ICONS[choice.kind]" class="size-3.5" />
            </template>
            {{ starts[choice.label] }}
          </AppButton>
        </Tip>
      </template>
    </div>
    <!--
      One row that scrolls sideways while the cards do not fit, so the files below stay in view.
      A side with more cards fades out, and a button there leads on. The padding keeps the focus ring and the shadows inside
      what the row shows.
    -->
    <div class="relative">
      <RovingFocusGroup as-child>
        <div
          ref="row"
          :aria-labelledby="headingId"
          role="group"
          class="scrollbar-none -m-1.5 flex scroll-px-12 gap-3.5 overflow-x-auto p-1.5 ltr:data-overflow-end:mask-r-from-[calc(100%-3rem)] ltr:data-overflow-start:mask-l-from-[calc(100%-3rem)] rtl:data-overflow-end:mask-l-from-[calc(100%-3rem)] rtl:data-overflow-start:mask-r-from-[calc(100%-3rem)]"
          :data-overflow-start="overflowStart || undefined"
          :data-overflow-end="overflowEnd || undefined"
          data-test-id="home-starts-row"
          @focusin="reveal"
        >
          <Tip
            v-if="!isMobile"
            :label="destination ? files.createIn({ place: destination }) : ''"
            :disabled="!destination"
            side="bottom"
          >
            <RovingFocusItem as-child>
              <StartCard
                class="min-w-37.5 flex-1"
                :name="starts.blank"
                :size="starts.anySize"
                data-test-id="home-new-design"
                @click="emit('new-document', 'design')"
              />
            </RovingFocusItem>
          </Tip>
          <RovingFocusItem v-for="start in STARTS" :key="start.id" as-child>
            <StartCard
              class="min-w-37.5 flex-1"
              :name="starts[start.name]"
              :size="start.size"
              :preview="startPreviewPath(start.id)"
              :data-test-id="`home-start-${start.id}`"
              @click="open(start)"
            />
          </RovingFocusItem>
        </div>
      </RovingFocusGroup>
      <!-- On the faded side. At the end of the row it leads back to the first card. -->
      <button
        v-if="overflowStart || overflowEnd"
        type="button"
        class="absolute top-1/2 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-none bg-(--chrome-raised) text-surface shadow-(--chrome-raised-shadow) hover:bg-hover pointer-coarse:size-11"
        :class="[focusStyles.ring, overflowEnd ? '-inset-e-1.5' : '-inset-s-1.5']"
        :aria-label="overflowEnd ? starts.showMore : starts.showFirst"
        data-test-id="home-starts-more"
        @click="scrollTowardHidden"
      >
        <icon-lucide-chevron-right v-if="overflowEnd" data-direction="reading" class="size-4.5" />
        <icon-lucide-chevron-left v-else data-direction="reading" class="size-4.5" />
      </button>
    </div>
  </section>
</template>
