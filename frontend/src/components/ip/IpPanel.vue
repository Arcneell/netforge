<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ApiError, ipsApi } from '@/api'
import type { IpContext } from '@/api/types'
import IpEditForm from '@/components/ip/IpEditForm.vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import SidePanel from '@/components/ui/SidePanel.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import VlanBadge from '@/components/VlanBadge.vue'
import { useIpPanel } from '@/composables/useIpPanel'
import { useAuthStore } from '@/stores/auth'
import { formatDate } from '@/utils/formatters'

type Mode = 'view' | 'edit' | 'create'

const { t } = useI18n()
const auth = useAuthStore()
const route = useRoute()
const { ipId, createRequest, version, close, cancelCreate } = useIpPanel()
const formRef = ref<InstanceType<typeof IpEditForm> | null>(null)
const createKey = ref(0)

const mode = ref<Mode>('view')
const ctx = ref<IpContext | null>(null)
const loading = ref(false)
const notFound = ref(false)
const failed = ref(false)
let token = 0

const isOpen = computed(() => ipId.value !== null || createRequest.value !== null)

async function load(id: number): Promise<void> {
  const mine = ++token
  loading.value = true
  notFound.value = false
  failed.value = false
  try {
    const data = await ipsApi.context(id)
    if (mine !== token) return
    ctx.value = data
  } catch (e) {
    if (mine !== token) return
    ctx.value = null
    if (e instanceof ApiError && e.status === 404) notFound.value = true
    else failed.value = true
  } finally {
    if (mine === token) loading.value = false
  }
}

watch(
  [ipId, version],
  ([id], [prev]) => {
    if (id === null) {
      token++
      ctx.value = null
      notFound.value = false
      failed.value = false
      loading.value = false
      mode.value = 'view'
      return
    }
    if (id !== prev) mode.value = 'view'
    void load(id)
  },
  { immediate: true },
)

// The create sheet has no history entry of its own: leaving the page (link or
// browser Back) must close it. Query-only changes (filters) keep it open.
watch(
  () => route.path,
  () => cancelCreate(),
)

watch(createRequest, (req) => {
  if (req) {
    mode.value = 'create'
    createKey.value++
  }
})

const title = computed(() =>
  mode.value === 'create' ? t('ip.new') : (ctx.value?.ip.address ?? t('ip.label')),
)

const statusTone = { assigned: 'success', reserved: 'warning', dhcp: 'primary' } as const

const firstMode = computed(() => ctx.value?.ports[0]?.port_mode ?? null)
const room = computed(() => ctx.value?.ports.find((p) => p.room)?.room ?? null)

function onEdit(): void {
  mode.value = 'edit'
}

function onCancel(): void {
  if (mode.value === 'create') void close()
  else mode.value = 'view'
}
</script>

<template>
  <SidePanel :open="isOpen" :title="title" :legend="t('ip.panelLegend')" @close="close()">
    <template v-if="mode === 'view' || mode === 'edit'">
      <div v-if="loading && !ctx" class="space-y-3 pt-2" data-testid="ip-panel-loading">
        <Skeleton height="1rem" />
        <Skeleton height="1rem" width="70%" />
        <Skeleton height="1rem" width="85%" />
        <Skeleton height="1rem" width="60%" />
      </div>

      <div v-else-if="notFound" class="py-6 space-y-4" data-testid="ip-panel-not-found">
        <p>{{ t('ip.notFound') }}</p>
        <Button variant="secondary" @click="close()">{{ t('common.close') }}</Button>
      </div>

      <p v-else-if="failed" class="py-6 text-danger" role="alert">{{ t('common.error') }}</p>

      <IpEditForm
        v-else-if="ctx && mode === 'edit' && auth.isAdmin"
        ref="formRef"
        mode="edit"
        :ctx="ctx"
        @saved="mode = 'view'"
      />

      <template v-else-if="ctx">
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt class="nf-legend">{{ t('ip.panel.machine') }}</dt>
          <dd class="font-mono break-all">{{ ctx.ip.hostname || '—' }}</dd>
          <dt class="nf-legend">MAC</dt>
          <dd class="font-mono break-all">{{ ctx.ip.mac || '—' }}</dd>
          <dt class="nf-legend">{{ t('ip.fields.status') }}</dt>
          <dd>
            <Badge :tone="statusTone[ctx.ip.status]">{{ t(`ip.status.${ctx.ip.status}`) }}</Badge>
          </dd>
          <dt class="nf-legend">{{ t('ip.fields.description') }}</dt>
          <dd class="break-words">{{ ctx.ip.description || '—' }}</dd>
          <dt class="nf-legend">{{ t('ip.fields.device') }}</dt>
          <dd>
            <template v-if="ctx.device">
              <RouterLink
                v-if="auth.isAdmin"
                :to="{ name: 'device-edit', params: { id: ctx.device.id } }"
                class="text-primary-700 hover:underline"
              >
                {{ ctx.device.name }}
              </RouterLink>
              <span v-else>{{ ctx.device.name }}</span>
            </template>
            <template v-else>—</template>
          </dd>
          <dt class="nf-legend">{{ t('ip.panel.updated') }}</dt>
          <dd>{{ formatDate(ctx.ip.updated_at) }}</dd>
        </dl>

        <section class="mt-6" data-testid="ip-network-path">
          <h3 class="nf-legend mb-2">{{ t('ip.panel.path') }}</h3>
          <ol class="relative border-l border-border-strong ml-1.5 pl-4 space-y-3 text-sm">
            <li>
              <span class="nf-legend block">{{ t('ip.panel.site') }}</span>
              <span class="font-mono">{{ ctx.site.code }}</span>
              <span class="text-fg-muted">{{ ctx.site.name }}</span>
              <span v-if="room" class="text-fg-muted">· {{ room.code }}</span>
            </li>
            <li v-if="ctx.vlan">
              <span class="nf-legend block">{{ t('ip.panel.vlan') }}</span>
              <VlanBadge :vlan="ctx.vlan" />
              <span v-if="firstMode" class="text-fg-muted">
                {{ t('ip.panel.mode', { mode: t(`port.modes.${firstMode}`) }) }}
              </span>
            </li>
            <template v-if="ctx.ports.length">
              <template v-for="p in ctx.ports" :key="p.port_id">
                <li>
                  <span class="nf-legend block">{{ t('ip.panel.port') }}</span>
                  <span class="font-mono">
                    {{ t('ip.panel.portLine', { switch: p.switch_name, n: p.port_number }) }}
                  </span>
                  <span v-if="p.port_label" class="text-fg-muted">({{ p.port_label }})</span>
                </li>
                <li v-for="u in p.uplinks ?? []" :key="`${p.port_id}-${u.local_port_number}`">
                  <span class="nf-legend block">{{ t('ip.panel.uplink') }}</span>
                  <span class="font-mono">
                    {{
                      t('ip.panel.uplinkLine', {
                        switch: u.remote_switch_name,
                        n: u.remote_port_number,
                      })
                    }}
                  </span>
                </li>
              </template>
            </template>
            <li v-else class="text-fg-muted">{{ t('ip.panel.notConnected') }}</li>
          </ol>
        </section>
      </template>
    </template>

    <IpEditForm
      v-else-if="mode === 'create' && auth.isAdmin"
      :key="createKey"
      ref="formRef"
      mode="create"
      :request="createRequest"
    />

    <template v-if="auth.isAdmin && ctx && mode === 'view' && !notFound" #footer>
      <Button variant="secondary" @click="onEdit">{{ t('ip.editAction') }}</Button>
    </template>
    <template v-else-if="auth.isAdmin && (mode === 'create' || (mode === 'edit' && ctx))" #footer>
      <Button :disabled="!formRef?.canSave" :loading="formRef?.saving" @click="formRef?.submit()">
        {{ t('common.save') }}
      </Button>
      <Button
        v-if="mode === 'edit'"
        variant="danger"
        :disabled="formRef?.saving"
        @click="formRef?.askRelease()"
      >
        {{ t('ip.form.release') }}
      </Button>
      <Button variant="secondary" @click="onCancel">{{ t('common.cancel') }}</Button>
    </template>
  </SidePanel>
</template>
