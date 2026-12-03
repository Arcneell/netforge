<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { KeyRound, Network, Sparkles, Webhook as WebhookIcon } from '@lucide/vue'
import PageHeader from '@/components/PageHeader.vue'
import ApiTokensSection from '@/components/settings/ApiTokensSection.vue'
import AiSection from '@/components/settings/AiSection.vue'
import WebhooksSection from '@/components/settings/WebhooksSection.vue'
import VrfsSection from '@/components/settings/VrfsSection.vue'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

// Sites and rooms moved to their own page: keep old `?tab=sites|rooms` links
// (bookmarks, search results) working.
{
  const legacy = route.query.tab
  if (legacy === 'sites' || legacy === 'rooms') {
    const h = route.query.highlight
    const prefix = legacy === 'sites' ? 'site-' : 'room-'
    void router.replace({
      name: 'sites',
      query: typeof h === 'string' && h ? { highlight: prefix + h } : {},
    })
  }
}

type SettingsTab = 'tokens' | 'ai' | 'webhooks' | 'vrfs'

const VALID_TABS: SettingsTab[] = ['tokens', 'ai', 'webhooks', 'vrfs']

function initialTab(): SettingsTab {
  const q = route.query.tab
  return typeof q === 'string' && (VALID_TABS as string[]).includes(q)
    ? (q as SettingsTab)
    : 'tokens'
}

const tab = ref<SettingsTab>(initialTab())

// A search result clicked while ALREADY on the settings page only changes
// the query string — the component doesn't remount, so `initialTab()` never
// reruns. Follow `?tab=` changes so the right tab opens in that case too.
watch(
  () => route.query.tab,
  (value) => {
    if (typeof value === 'string' && (VALID_TABS as string[]).includes(value)) {
      tab.value = value as SettingsTab
    }
  },
)

// Several sections are past the point where a pill group reads as a control rather
// than navigation — an underlined tab bar (the same `.nf-tab` the workspaces
// use) keeps them legible and scannable in one row.
const tabs = computed<{ value: SettingsTab; label: string; icon: Component }[]>(() => [
  { value: 'tokens', label: t('settings.tokensTab'), icon: KeyRound },
  { value: 'ai', label: t('settings.aiTab'), icon: Sparkles },
  { value: 'webhooks', label: t('settings.webhooksTab'), icon: WebhookIcon },
  { value: 'vrfs', label: t('settings.vrfsTab'), icon: Network },
])
</script>

<template>
  <div class="px-4 py-8 sm:px-8 max-w-[1400px] mx-auto nf-stagger">
    <PageHeader :title="t('nav.settings')" :subtitle="t('settings.subtitle')" />

    <!-- Section navigation. Underlined tabs, one row, horizontally scrollable
         on narrow viewports so the bar never wraps into two lines. -->
    <div class="border-b border-border mb-6">
      <div
        class="flex items-center gap-6 overflow-x-auto"
        role="tablist"
        :aria-label="t('settings.tabsLabel')"
      >
        <button
          v-for="s in tabs"
          :id="`settings-tab-${s.value}`"
          :key="s.value"
          type="button"
          role="tab"
          :aria-selected="tab === s.value"
          :aria-controls="`settings-panel-${s.value}`"
          :class="['nf-tab', tab === s.value ? 'nf-tab-active' : '']"
          @click="tab = s.value"
        >
          <component :is="s.icon" class="w-4 h-4" :stroke-width="1.9" aria-hidden="true" />
          {{ s.label }}
        </button>
      </div>
    </div>

    <!-- API tokens -->
    <ApiTokensSection
      v-if="tab === 'tokens'"
      id="settings-panel-tokens"
      role="tabpanel"
      aria-labelledby="settings-tab-tokens"
    />

    <!-- AI -->
    <AiSection
      v-else-if="tab === 'ai'"
      id="settings-panel-ai"
      role="tabpanel"
      aria-labelledby="settings-tab-ai"
    />

    <!-- Webhooks -->
    <WebhooksSection
      v-else-if="tab === 'webhooks'"
      id="settings-panel-webhooks"
      role="tabpanel"
      aria-labelledby="settings-tab-webhooks"
    />

    <!-- VRFs -->
    <VrfsSection
      v-else
      id="settings-panel-vrfs"
      role="tabpanel"
      aria-labelledby="settings-tab-vrfs"
    />
  </div>
</template>
