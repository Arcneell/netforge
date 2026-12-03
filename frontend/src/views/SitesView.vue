<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Building2, DoorOpen, Pencil, Plus, Trash2 } from '@lucide/vue'
import PageHeader from '@/components/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import SiteEditor from '@/components/editors/SiteEditor.vue'
import RoomEditor from '@/components/editors/RoomEditor.vue'
import { roomsApi, sitesApi } from '@/api'
import type { Room, RoomOverview, Site, SiteOverview } from '@/api'
import { useAuth } from '@/composables/useAuth'
import { useToast } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { useRowHighlight } from '@/composables/useRowHighlight'

const { t } = useI18n()
const { isAdmin } = useAuth()
const { success } = useToast()
const { notify } = useApiErrorMessage()
// Rows carry `data-row-id="site-<id>"` / `"room-<id>"` — the keys GlobalSearch
// and the legacy Settings redirect put in `?highlight=`.
const { applyHighlight, rowClass } = useRowHighlight()

const sites = ref<SiteOverview[]>([])
const loading = ref(true)
const loadError = ref(false)

async function load() {
  loadError.value = false
  try {
    sites.value = await sitesApi.overview()
  } catch (err) {
    loadError.value = true
    notify(err)
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  await load()
  await applyHighlight()
})

const roomTotal = computed(() => sites.value.reduce((n, s) => n + s.rooms.length, 0))

const countLinks = (s: SiteOverview) => [
  { key: 'prefixes', to: `/subnets?site=${s.id}`, n: s.subnet_count },
  { key: 'ips', to: `/ips?site=${s.id}`, n: s.ip_count },
  { key: 'vlans', to: `/vlans?site=${s.id}`, n: s.vlan_count },
  { key: 'switches', to: `/switches?site=${s.id}`, n: s.switch_count },
  { key: 'devices', to: `/devices?site=${s.id}`, n: s.device_count },
]

// --- Editors (the overview carries every field the editors read) ---
const siteEditorOpen = ref(false)
const editingSite = ref<Site | null>(null)
const roomEditorOpen = ref(false)
const editingRoom = ref<Room | null>(null)
const roomSiteId = ref<number | null>(null)

function openNewSite() {
  editingSite.value = null
  siteEditorOpen.value = true
}
function openEditSite(s: SiteOverview) {
  editingSite.value = s as unknown as Site
  siteEditorOpen.value = true
}
function openNewRoom(s: SiteOverview) {
  editingRoom.value = null
  roomSiteId.value = s.id
  roomEditorOpen.value = true
}
function openEditRoom(s: SiteOverview, r: RoomOverview) {
  editingRoom.value = { ...r, site_id: s.id } as unknown as Room
  roomSiteId.value = s.id
  roomEditorOpen.value = true
}

// --- Delete ---
const siteToDelete = ref<SiteOverview | null>(null)
const roomToDelete = ref<RoomOverview | null>(null)
const deleting = ref(false)

async function confirmDelete() {
  const site = siteToDelete.value
  const room = roomToDelete.value
  if (!site && !room) return
  deleting.value = true
  try {
    if (site) await sitesApi.delete(site.id)
    else if (room) await roomsApi.delete(room.id)
    success(t('common.success'))
    siteToDelete.value = null
    roomToDelete.value = null
    await load()
  } catch (err) {
    // 409 (still has rooms / prefixes / devices): keep the item, show why.
    notify(err)
    siteToDelete.value = null
    roomToDelete.value = null
  } finally {
    deleting.value = false
  }
}
function cancelDelete() {
  siteToDelete.value = null
  roomToDelete.value = null
}
const deleteLabel = computed(() => siteToDelete.value?.code ?? roomToDelete.value?.code ?? '')
</script>

<template>
  <div class="px-4 py-8 sm:px-8 max-w-[1400px] mx-auto nf-stagger">
    <PageHeader
      :title="t('nav.sites')"
      :subtitle="
        loading
          ? undefined
          : `${t('site.page.sites', { n: sites.length }, sites.length)}, ${t('site.page.rooms', { n: roomTotal }, roomTotal)}`
      "
    >
      <template #actions>
        <Button v-if="isAdmin" variant="primary" @click="openNewSite">
          <Plus class="w-4 h-4" aria-hidden="true" />
          {{ t('site.new') }}
        </Button>
      </template>
    </PageHeader>

    <p v-if="loadError" class="text-sm text-danger" role="alert">{{ t('errors.unknown') }}</p>

    <div
      v-else-if="!loading && sites.length === 0"
      class="border border-border bg-surface px-6 py-12 text-center"
    >
      <Building2 class="w-8 h-8 mx-auto text-fg-muted mb-3" aria-hidden="true" />
      <p class="font-medium">{{ t('site.emptyTitle') }}</p>
      <p class="text-sm text-fg-muted mt-1">{{ t('site.empty') }}</p>
      <Button v-if="isAdmin" class="mt-4" variant="primary" @click="openNewSite">
        <Plus class="w-4 h-4" aria-hidden="true" />
        {{ t('site.new') }}
      </Button>
    </div>

    <div v-else class="grid grid-cols-1 xl:grid-cols-2 gap-5">
      <article
        v-for="s in sites"
        :key="s.id"
        :data-row-id="`site-${s.id}`"
        :class="[
          'bg-plate text-plate-fg border border-plate-border p-5 flex flex-col gap-4',
          rowClass({ id: `site-${s.id}` }),
        ]"
      >
        <header class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h2 class="font-mono text-2xl font-semibold tracking-tight">{{ s.code }}</h2>
            <p class="font-medium">{{ s.name }}</p>
            <p v-if="s.address" class="text-sm text-plate-fg-muted">{{ s.address }}</p>
          </div>
          <div v-if="isAdmin" class="flex items-center gap-1 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              icon-only
              :aria-label="`${t('common.edit')} ${s.code}`"
              :title="t('site.edit')"
              @click="openEditSite(s)"
            >
              <Pencil class="w-4 h-4" aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon-only
              :aria-label="`${t('common.delete')} ${s.code}`"
              :title="t('common.delete')"
              @click="siteToDelete = s"
            >
              <Trash2 class="w-4 h-4 text-danger" aria-hidden="true" />
            </Button>
          </div>
        </header>

        <dl class="grid grid-cols-2 sm:grid-cols-5 gap-x-4 gap-y-1">
          <div v-for="c in countLinks(s)" :key="c.key" class="min-w-0">
            <dt class="text-xs uppercase tracking-wide text-plate-fg-muted">
              {{ t(`site.counts.${c.key}`) }}
            </dt>
            <dd class="font-mono text-lg">
              <RouterLink
                v-if="c.n > 0"
                :to="c.to"
                class="inline-flex items-center max-md:min-h-11 underline decoration-plate-border underline-offset-4 hover:text-primary-400"
              >
                {{ c.n }}
              </RouterLink>
              <span v-else class="inline-flex items-center max-md:min-h-11 text-plate-fg-muted">
                0
              </span>
            </dd>
          </div>
        </dl>

        <section class="border-t border-plate-border pt-3">
          <div class="flex items-center justify-between gap-2 mb-2">
            <h3 class="nf-legend flex items-center gap-1.5">
              <DoorOpen class="w-4 h-4" aria-hidden="true" />
              {{ t('site.rooms') }}
            </h3>
            <Button v-if="isAdmin" variant="ghost" size="sm" @click="openNewRoom(s)">
              <Plus class="w-4 h-4" aria-hidden="true" />
              {{ t('site.addRoom') }}
            </Button>
          </div>
          <p v-if="s.rooms.length === 0" class="text-sm text-plate-fg-muted">
            {{ t('site.noRooms') }}
          </p>
          <ul v-else class="divide-y divide-plate-border">
            <li
              v-for="r in s.rooms"
              :key="r.id"
              :data-row-id="`room-${r.id}`"
              :class="[
                'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1.5',
                rowClass({ id: `room-${r.id}` }),
              ]"
            >
              <div class="min-w-0">
                <span class="font-mono">{{ r.code }}</span>
                <span v-if="r.description" class="text-sm text-plate-fg-muted ml-2">
                  {{ r.description }}
                </span>
              </div>
              <div class="flex items-center gap-1 text-sm">
                <span class="inline-flex flex-wrap items-center gap-x-1">
                  <RouterLink
                    v-if="r.switch_count > 0"
                    :to="`/switches?room=${r.id}`"
                    class="inline-flex items-center max-md:min-h-11 underline decoration-plate-border underline-offset-4 hover:text-primary-400"
                  >
                    {{ t('site.roomCounts.switches', { n: r.switch_count }, r.switch_count) }}
                  </RouterLink>
                  <span v-else class="text-plate-fg-muted">
                    {{ t('site.roomCounts.switches', { n: 0 }, 0) }}
                  </span>
                  <span aria-hidden="true">·</span>
                  <RouterLink
                    v-if="r.device_count > 0"
                    :to="`/devices?room=${r.id}`"
                    class="inline-flex items-center max-md:min-h-11 underline decoration-plate-border underline-offset-4 hover:text-primary-400"
                  >
                    {{ t('site.roomCounts.devices', { n: r.device_count }, r.device_count) }}
                  </RouterLink>
                  <span v-else class="text-plate-fg-muted">
                    {{ t('site.roomCounts.devices', { n: 0 }, 0) }}
                  </span>
                </span>
                <template v-if="isAdmin">
                  <Button
                    variant="ghost"
                    size="sm"
                    icon-only
                    :aria-label="`${t('common.edit')} ${r.code}`"
                    :title="t('room.edit')"
                    @click="openEditRoom(s, r)"
                  >
                    <Pencil class="w-4 h-4" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon-only
                    :aria-label="`${t('common.delete')} ${r.code}`"
                    :title="t('common.delete')"
                    @click="roomToDelete = r"
                  >
                    <Trash2 class="w-4 h-4 text-danger" aria-hidden="true" />
                  </Button>
                </template>
              </div>
            </li>
          </ul>
        </section>
      </article>
    </div>

    <SiteEditor
      :open="siteEditorOpen"
      :site="editingSite"
      @close="siteEditorOpen = false"
      @saved="load"
    />
    <RoomEditor
      :open="roomEditorOpen"
      :room="editingRoom"
      :site-id="roomSiteId"
      @close="roomEditorOpen = false"
      @saved="load"
    />
    <ConfirmDialog
      :open="!!siteToDelete || !!roomToDelete"
      :title="t('common.confirmDelete.title', { label: deleteLabel })"
      :message="t('common.confirmDelete.message')"
      :confirm-label="t('common.delete')"
      variant="danger"
      :loading="deleting"
      @confirm="confirmDelete"
      @cancel="cancelDelete"
    />
  </div>
</template>
