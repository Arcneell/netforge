<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { Search, Ellipsis } from '@lucide/vue'
import { useAuth } from '@/composables/useAuth'
import { prefetchRoute } from '@/composables/useRoutePrefetch'
import { isMoreActive, mobilePrimaryItems } from './navConfig'

defineEmits<{ (e: 'open-search'): void; (e: 'open-more'): void }>()

const { isAdmin } = useAuth()
const route = useRoute()
const items = computed(() => mobilePrimaryItems(isAdmin.value))
const moreActive = computed(() => isMoreActive(route.path, isAdmin.value))

// Same shape for every cell so the row reads as one strip of labelled keys.
const cell =
  'relative flex flex-1 min-h-11 flex-col items-center justify-center gap-0.5 border-t-2 text-2xs font-medium transition-colors duration-150 ease-panel'
</script>

<template>
  <nav
    class="fixed inset-x-0 bottom-0 z-30 flex bg-plate text-plate-fg border-t border-plate-border h-(--nf-tabbar-h) pb-[env(safe-area-inset-bottom)]"
    :aria-label="$t('nav.mobileTabs')"
  >
    <button
      type="button"
      :class="[cell, 'border-transparent text-plate-fg-muted hover:text-plate-fg']"
      @click="$emit('open-search')"
    >
      <Search class="w-[18px] h-[18px]" :stroke-width="1.75" aria-hidden="true" />
      <span>{{ $t('common.search') }}</span>
    </button>

    <RouterLink
      v-for="item in items"
      :key="item.to"
      v-slot="{ href, navigate, isActive }"
      :to="item.to"
      custom
    >
      <a
        :href="href"
        :class="[
          cell,
          isActive
            ? 'border-primary-400 text-plate-fg'
            : 'border-transparent text-plate-fg-muted hover:text-plate-fg',
        ]"
        :aria-current="isActive ? 'page' : undefined"
        @click="navigate"
        @focus="prefetchRoute(item.to)"
      >
        <component
          :is="item.icon"
          class="w-[18px] h-[18px]"
          :stroke-width="1.75"
          aria-hidden="true"
        />
        <span>{{ $t(item.labelKey) }}</span>
      </a>
    </RouterLink>

    <button
      type="button"
      :class="[
        cell,
        moreActive
          ? 'border-primary-400 text-plate-fg'
          : 'border-transparent text-plate-fg-muted hover:text-plate-fg',
      ]"
      :aria-current="moreActive ? 'page' : undefined"
      @click="$emit('open-more')"
    >
      <Ellipsis class="w-[18px] h-[18px]" :stroke-width="1.75" aria-hidden="true" />
      <span>{{ $t('nav.more') }}</span>
    </button>
  </nav>
</template>
