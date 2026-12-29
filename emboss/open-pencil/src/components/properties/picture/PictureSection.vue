<script setup lang="ts">
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { selectedPictures } from '@/app/editor/picture/shown'
import { lazyComponent } from '@/app/shell/lazy-component'
import PanelSection from '@/components/ui/panel/PanelSection.vue'

/** What a beginner does to a picture: cut it out, crop it, adjust it, or swap it for another. */
const PictureControls = lazyComponent(() => import('./PictureControls.vue'))
const PicturesControls = lazyComponent(() => import('./PicturesControls.vue'))

const store = useEditorStore()
const messages = useMessages('picture')
const pictures = useSceneComputed(() => selectedPictures(store))
const only = computed(() => (pictures.value.length === 1 ? pictures.value[0] : null))
</script>

<template>
  <PanelSection
    v-if="pictures.length > 0"
    section="picture"
    :label="messages.picture"
    data-test-id="picture-section"
  >
    <PictureControls v-if="only" :key="only.node.id" :picture="only" />
    <PicturesControls v-else :pictures="pictures" />
  </PanelSection>
</template>
