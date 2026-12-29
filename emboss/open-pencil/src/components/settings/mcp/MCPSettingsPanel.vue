<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { AUTOMATION_HTTP_PORT } from '@open-pencil/core/constants'
import { useMessages } from '@open-pencil/vue/i18n'

import { useMCPServerSetup } from '@/app/ai/agents/setup/use'
import { localMCPCommand } from '@/app/automation/mcp/connect'
import { restartFixesMCPFailure } from '@/app/automation/mcp/failure'
import { IS_LOCAL_APP } from '@/app/automation/mcp/local-app'
import {
  isMCPPort,
  MCP_PORT_RANGE,
  mcpAuthenticationEnabled,
  mcpPort,
  mcpRootDirectory,
  mcpSelectionOnly
} from '@/app/automation/mcp/preferences'
import { localMCPAvailable, mcpRuntime } from '@/app/automation/mcp/runtime'
import { useMCPSettings } from '@/app/automation/mcp/settings/use'
import { needsMCPInstall } from '@/app/automation/mcp/setup-prompt'
import { openToolAccessSettings, toolAccessCounts } from '@/app/automation/tool-access/settings/use'
import { useFollowAgents } from '@/app/presence/follow-agents'
import { canRunHostProcesses } from '@/app/tauri/capabilities'
import { isTauri } from '@/app/tauri/env'
import SettingsGroup from '@/components/settings/layout/SettingsGroup.vue'
import SettingsRow from '@/components/settings/layout/SettingsRow.vue'
import SettingsSection from '@/components/settings/layout/SettingsSection.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppStatus from '@/components/ui/feedback/AppStatus.vue'
import AppCopyField from '@/components/ui/input/AppCopyField.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppSwitch from '@/components/ui/toggle/AppSwitch.vue'

import MCPFailureAlert from './MCPFailureAlert.vue'

const ai = useMessages('ai')
const automation = useMessages('automation')
const settings = useMessages('settings')
const common = useMessages('common')
const available = localMCPAvailable()
const followAgents = useFollowAgents()
/** The copy of the app for friends has no server, so there is nothing to set up or repair. */
const included = computed(() => mcpRuntime.failure?.code !== 'not-included')
const restarting = computed(() => mcpRuntime.status === 'starting' || mcpRuntime.checking)
const alertRestarts = computed(() =>
  Boolean(mcpRuntime.failure && restartFixesMCPFailure(mcpRuntime.failure))
)
const statusMessage = computed(
  () =>
    ({
      idle: automation.value.statusIdle,
      starting: automation.value.statusStarting,
      running: automation.value.statusRunning,
      stopped: automation.value.statusStopped,
      error: automation.value.statusError
    })[mcpRuntime.status]
)
const statusTone = computed(
  () =>
    (
      {
        idle: 'neutral',
        starting: 'pending',
        running: 'success',
        stopped: 'neutral',
        error: 'error'
      } as const
    )[mcpRuntime.status]
)
const stdioCommand = computed(() => localMCPCommand())
const devControl = import.meta.env.DEV
const { restart, chooseRootDirectory } = useMCPSettings()
// Typed freely, kept only once it is a port the desktop app takes.
const portDraft = ref<string | number>(mcpPort.value)
watch(mcpPort, (port) => (portDraft.value = port))
const portValid = computed(() => isMCPPort(Number(portDraft.value)))
function commitPort() {
  if (portValid.value) mcpPort.value = Number(portDraft.value)
}
// Checked only while the failure is one an install fixes.
const serverSetup = useMCPServerSetup(() =>
  Boolean(mcpRuntime.failure && needsMCPInstall(mcpRuntime.failure))
)
</script>

<template>
  <SettingsSection data-test-id="settings-mcp-automation-panel">
    <template #title>{{ automation.localServer }}</template>
    <template #description>
      {{ automation.description }}
    </template>
    <!-- While the alert offers Restart as its fix, it is the only Restart on the page. -->
    <template v-if="available && included && !alertRestarts" #actions>
      <AppButton
        variant="outline"
        :disabled="mcpRuntime.externallyManaged"
        :loading="restarting"
        data-test-id="settings-mcp-restart"
        @click="restart"
      >
        {{ mcpRuntime.externallyManaged ? automation.externallyManaged : automation.restart }}
      </AppButton>
    </template>
    <AppAlert v-if="!available" :heading="automation.localServerDesktopOnly" />
    <AppAlert
      v-else-if="!included"
      :heading="automation.mcpNotIncluded"
      :description="automation.mcpNotIncludedDescription"
      data-test-id="settings-mcp-not-included"
    />
    <template v-else>
      <SettingsGroup data-slot="mcp-server-status">
        <SettingsRow>
          <template #label>
            <AppStatus :tone="statusTone">{{ statusMessage }}</AppStatus>
          </template>
          <template v-if="mcpRuntime.version" #description>
            <span class="mt-1 block text-2xs text-muted"
              >{{ automation.version }} <code>{{ mcpRuntime.version }}</code></span
            >
          </template>
        </SettingsRow>
        <div class="px-3 py-2.5 chrome:px-0">
          <AppCopyField
            :value="mcpRuntime.endpoint"
            :copy-label="common.copy"
            :copied-label="common.copied"
            :ui="{ value: 'truncate' }"
          />
        </div>
        <div v-if="stdioCommand" class="px-3 py-2.5 chrome:px-0">
          <p class="mb-1.5 text-2xs leading-relaxed text-muted">
            {{ automation.mcpConnectCommand }}
          </p>
          <AppCopyField
            :value="stdioCommand"
            :copy-label="common.copy"
            :copied-label="common.copied"
            :ui="{ value: 'truncate' }"
            data-test-id="settings-mcp-stdio-command"
          />
        </div>
      </SettingsGroup>
      <SettingsGroup>
        <!-- The local app's server always asks for its token. -->
        <SettingsRow
          v-if="!IS_LOCAL_APP"
          :label="automation.authentication"
          :description="automation.authenticationDescription"
        >
          <AppSwitch
            v-model="mcpAuthenticationEnabled"
            :label="automation.authentication"
            data-test-id="settings-mcp-authentication"
          />
        </SettingsRow>
        <SettingsRow
          :label="automation.selectionScope"
          :description="automation.selectionScopeDescription"
        >
          <AppSwitch
            v-model="mcpSelectionOnly"
            :label="automation.selectionScope"
            data-test-id="settings-mcp-selection-scope"
          />
        </SettingsRow>
        <!-- The chat's header has the same switch; this one is for people who only connect a client. -->
        <SettingsRow :label="ai.followAgents" :description="automation.followAgentsDescription">
          <AppSwitch
            v-model="followAgents"
            :label="ai.followAgents"
            data-test-id="settings-mcp-follow-agents"
          />
        </SettingsRow>
        <SettingsRow
          v-if="canRunHostProcesses()"
          :label="automation.port"
          :description="automation.portDescription"
          :modified="mcpPort !== AUTOMATION_HTTP_PORT"
          @reset="mcpPort = AUTOMATION_HTTP_PORT"
        >
          <AppInput
            v-model="portDraft"
            type="number"
            class="w-24"
            :min="MCP_PORT_RANGE.min"
            :max="MCP_PORT_RANGE.max"
            :step="1"
            :aria-label="automation.port"
            :state="portValid ? 'idle' : 'invalid'"
            data-test-id="settings-mcp-port"
            @change="commitPort"
          />
        </SettingsRow>
        <SettingsRow v-if="devControl" :label="automation.rootDirectory">
          <template #description>
            <code class="mt-1 block text-2xs break-all text-surface">{{
              mcpRootDirectory || automation.rootDirectoryDefault
            }}</code>
            <span class="mt-1 block text-2xs leading-relaxed text-muted">{{
              automation.rootDirectoryDescription
            }}</span>
          </template>
          <div v-if="mcpRootDirectory || isTauri()" class="flex flex-wrap justify-end gap-2">
            <AppButton
              v-if="mcpRootDirectory"
              size="xs"
              variant="outline"
              @click="mcpRootDirectory = ''"
              >{{ automation.useDefaultRoot }}</AppButton
            >
            <AppButton
              v-if="isTauri()"
              size="xs"
              variant="outline"
              data-test-id="settings-mcp-root-directory"
              @click="chooseRootDirectory"
              >{{ automation.chooseRootDirectory }}</AppButton
            >
          </div>
        </SettingsRow>
        <SettingsRow
          :label="settings.toolAccess"
          :description="automation.toolsEnabled(toolAccessCounts.mcp)"
        >
          <AppButton
            size="xs"
            variant="outline"
            data-test-id="settings-mcp-tool-access"
            @click="openToolAccessSettings('mcp')"
            >{{ settings.edit }}</AppButton
          >
        </SettingsRow>
      </SettingsGroup>
      <MCPFailureAlert
        v-if="mcpRuntime.failure"
        :failure="mcpRuntime.failure"
        :setup="serverSetup.state.value"
        :restarting="restarting"
        :externally-managed="mcpRuntime.externallyManaged"
        @install="serverSetup.install"
        @restart="restart"
        @check="serverSetup.check"
      />
    </template>
  </SettingsSection>
</template>
