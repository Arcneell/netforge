<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useUiStore } from '@/stores/ui'
import { useAuth } from '@/composables/useAuth'
import { prefetchRoute, prefetchRoutesWhenIdle } from '@/composables/useRoutePrefetch'
import BrandMark from '@/components/BrandMark.vue'
import { visibleNavGroups } from '@/components/nav/navConfig'

const ui = useUiStore()
const { sidebarCollapsed } = storeToRefs(ui)
const { isAdmin } = useAuth()

const visibleGroups = computed(() => visibleNavGroups(isAdmin.value))

const showLabels = computed(() => !sidebarCollapsed.value)

// Warm the primary nav's chunks once the browser is idle. Every route is
// lazy-loaded, and Vue Router will not navigate until the import resolves — so
// without this the first click on any entry stares at the old page while the
// chunk downloads. See `composables/useRoutePrefetch.ts`.
//
// Hover/focus prefetch below covers the pointer case; this one covers the first
// click on something never hovered, which is every touch tap and every keyboard
// user tabbing to an entry and pressing Enter.
onMounted(() => {
  prefetchRoutesWhenIdle(visibleGroups.value.flatMap((g) => g.items.map((i) => i.to)))
})
</script>

<template>
  <!-- The rail. An engraved plate bolted to the left edge of the cabinet: dark
       in both themes, square, and the only large dark mass in the light theme.
       Everything it holds is a label on hardware. -->
  <aside
    :class="[
      // 160ms on the width: the labels are toggled with `v-if` rather than
      // faded, so a slower collapse just gives the eye more time to notice
      // them pop. Snapping through it reads as one mechanical movement.
      // Under md the bottom tab bar and its More sheet replace the rail.
      'hidden md:flex flex-col bg-plate text-plate-fg transition-[width] duration-160 ease-soft',
      sidebarCollapsed ? 'w-14' : 'w-60',
    ]"
    :aria-label="$t('nav.primary')"
  >
    <div :class="['h-13 flex items-center shrink-0', sidebarCollapsed ? 'justify-center' : 'px-4']">
      <BrandMark :show-wordmark="showLabels" :size="22" on-plate />
    </div>

    <nav class="flex-1 overflow-y-auto overflow-x-hidden pb-4">
      <div v-for="(group, gi) in visibleGroups" :key="group.legendKey ?? 'lead'">
        <!-- Legend, or a bare hairline once the rail is collapsed and there is
             no room to name the group. The first group needs neither: the
             brand above it already closes off the top. -->
        <p
          v-if="showLabels && group.legendKey"
          class="nf-legend text-plate-fg-muted px-4 pb-2"
          :class="gi === 0 ? 'pt-3' : 'pt-5'"
        >
          {{ $t(group.legendKey) }}
        </p>
        <hr
          v-else-if="!showLabels && gi > 0"
          class="border-plate-border mx-3 my-3"
          aria-hidden="true"
        />

        <ul>
          <li v-for="item in group.items" :key="item.to">
            <RouterLink v-slot="{ href, navigate, isActive, isExactActive }" :to="item.to" custom>
              <a
                :href="href"
                :class="[
                  'relative group flex items-center gap-3 h-9 text-base',
                  'transition-colors duration-150 ease-panel',
                  showLabels ? 'px-4' : 'justify-center',
                  (item.to === '/' ? isExactActive : isActive)
                    ? 'bg-plate-raised text-plate-fg font-medium'
                    : 'text-plate-fg-muted font-normal hover:bg-plate-raised hover:text-plate-fg',
                ]"
                :title="showLabels ? undefined : $t(item.labelKey)"
                :aria-current="(item.to === '/' ? isExactActive : isActive) ? 'page' : undefined"
                @click="navigate"
                @mouseenter="prefetchRoute(item.to)"
                @focus="prefetchRoute(item.to)"
              >
                <!-- The lit rail contact. Flush to the plate's left edge, 2px,
                     accent — the whole "you are here" signal, no pill, no tint
                     bleeding across the row. -->
                <span
                  v-if="item.to === '/' ? isExactActive : isActive"
                  class="absolute left-0 top-0 bottom-0 w-[2px] bg-primary-400"
                  aria-hidden="true"
                />
                <component
                  :is="item.icon"
                  class="w-[17px] h-[17px] shrink-0"
                  :stroke-width="1.75"
                  aria-hidden="true"
                />
                <span v-if="showLabels" class="truncate">{{ $t(item.labelKey) }}</span>
              </a>
            </RouterLink>
          </li>
        </ul>
      </div>
    </nav>

    <div class="border-t border-plate-border">
      <button
        type="button"
        class="w-full inline-flex items-center justify-center h-9 text-plate-fg-muted hover:bg-plate-raised hover:text-plate-fg transition-colors duration-150 ease-panel"
        :aria-label="sidebarCollapsed ? $t('nav.expandSidebar') : $t('nav.collapseSidebar')"
        @click="ui.toggleSidebar()"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          class="w-4 h-4"
          :class="sidebarCollapsed ? 'rotate-180' : ''"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="m15 6-6 6 6 6" />
        </svg>
      </button>
    </div>
  </aside>
</template>
