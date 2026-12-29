<script setup lang="ts">
import { ToastProvider, ToastViewport } from 'reka-ui'
import { useTemplateRef } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useClosingToasts } from '@/app/shell/grow/toasts'
import { toast, toastDuration } from '@/app/shell/ui'
import AppToast from '@/components/ui/feedback/AppToast.vue'

const common = useMessages('common')
const settings = useMessages('settings')

useClosingToasts(useTemplateRef<InstanceType<typeof ToastViewport>>('list'))
</script>

<template>
  <ToastProvider swipe-direction="up">
    <AppToast
      v-for="t in toast.toasts.value"
      :key="t.id"
      :message="t.message"
      :variant="t.variant"
      :count="t.count"
      :progress="t.progress"
      :progress-label="t.progressLabel"
      :action-label="t.action?.label"
      :duration="toastDuration(t)"
      :copyable="t.variant !== 'default'"
      :copy-label="common.copyMessage"
      :copied-label="common.copiedExclamation"
      :close-label="common.close"
      @close="toast.remove(t.id)"
      @action="t.action?.run(t.id)"
    />
    <!-- Under the bar, at the end of the line. -->
    <ToastViewport
      ref="list"
      :label="`${settings.notifications} (F8)`"
      class="fixed inset-e-4 top-13.5 z-[9999] flex flex-col items-end gap-2"
    />
  </ToastProvider>
</template>
