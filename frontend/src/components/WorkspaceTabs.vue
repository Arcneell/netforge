<script setup lang="ts">
import { onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { prefetchRoute, prefetchRoutesWhenIdle } from '@/composables/useRoutePrefetch'

/**
 * Sub-navigation for a workspace — a group of related pages that used to be
 * separate sidebar entries. Sits directly under the app topbar and stays put
 * while the page below it scrolls, so the group you're in is always visible.
 */
export interface WorkspaceTab {
  to: string
  label: string
}

const props = defineProps<{ tabs: WorkspaceTab[] }>()

// Tabs within a workspace get clicked in sequence far more often than sidebar
// entries do, so warm the whole strip as soon as the browser is idle rather than
// waiting for a hover on each one. Every route is lazy and Vue Router blocks on
// the import — see `composables/useRoutePrefetch.ts`.
onMounted(() => {
  prefetchRoutesWhenIdle(props.tabs.map((t) => t.to))
})
</script>

<template>
  <div class="sticky top-0 z-10 bg-bg/85 backdrop-blur-xs border-b border-border">
    <nav
      class="flex items-center gap-6 px-4 sm:px-8 max-w-[1400px] mx-auto overflow-x-auto"
      :aria-label="$t('nav.workspaceSections')"
    >
      <RouterLink
        v-for="tab in tabs"
        :key="tab.to"
        v-slot="{ href, navigate, isActive }"
        :to="tab.to"
        custom
      >
        <a
          :href="href"
          :class="['nf-tab', isActive ? 'nf-tab-active' : '']"
          :aria-current="isActive ? 'page' : undefined"
          @click="navigate"
          @mouseenter="prefetchRoute(tab.to)"
          @focus="prefetchRoute(tab.to)"
        >
          {{ tab.label }}
        </a>
      </RouterLink>
    </nav>
  </div>
</template>
