<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { LogOut } from '@lucide/vue'
import { useAuth } from '@/composables/useAuth'
import SidePanel from '@/components/ui/SidePanel.vue'
import ThemeToggle from '@/components/ThemeToggle.vue'
import LocaleSwitcher from '@/components/LocaleSwitcher.vue'
import { mobilePrimaryItems, visibleNavGroups } from './navConfig'

defineProps<{ open: boolean }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const { isAdmin, user, logout } = useAuth()
const route = useRoute()

// Same prefix rule as isMoreActive, so /switches/3 marks "Switches".
const isCurrent = (to: string) =>
  to === '/' ? route.path === '/' : route.path === to || route.path.startsWith(to + '/')

// Everything reachable on desktop stays reachable here: the tab bar already
// carries the primary entries, so list the rest, group legends included.
const groups = computed(() => {
  const primary = new Set(mobilePrimaryItems(isAdmin.value).map((i) => i.to))
  return visibleNavGroups(isAdmin.value)
    .map((g) => ({ ...g, items: g.items.filter((i) => !primary.has(i.to)) }))
    .filter((g) => g.items.length > 0)
})

async function onLogout() {
  emit('close')
  await logout()
  window.location.href = '/login'
}
</script>

<template>
  <SidePanel :open="open" :title="$t('nav.more')" @close="emit('close')">
    <div v-for="group in groups" :key="group.legendKey ?? 'lead'">
      <p v-if="group.legendKey" class="nf-legend !text-plate-fg-muted pt-4 pb-1">
        {{ $t(group.legendKey) }}
      </p>
      <ul>
        <li v-for="item in group.items" :key="item.to">
          <RouterLink
            :to="item.to"
            :aria-current="isCurrent(item.to) ? 'page' : undefined"
            class="flex items-center gap-3 min-h-11 text-base text-plate-fg hover:bg-plate-raised transition-colors duration-150 ease-panel"
            @click="emit('close')"
          >
            <component
              :is="item.icon"
              class="w-[17px] h-[17px] shrink-0"
              :stroke-width="1.75"
              aria-hidden="true"
            />
            <span class="truncate">{{ $t(item.labelKey) }}</span>
          </RouterLink>
        </li>
      </ul>
    </div>

    <hr class="my-4 border-plate-border" />
    <p v-if="user?.email" class="text-sm text-plate-fg-muted truncate pb-3">{{ user.email }}</p>
    <div class="flex items-center gap-3 pb-3">
      <LocaleSwitcher />
      <ThemeToggle />
    </div>
    <button
      type="button"
      class="flex items-center gap-3 min-h-11 w-full text-base text-plate-fg hover:bg-plate-raised transition-colors duration-150 ease-panel"
      @click="onLogout"
    >
      <LogOut class="w-[17px] h-[17px]" :stroke-width="1.75" aria-hidden="true" />
      {{ $t('auth.signOut') }}
    </button>
  </SidePanel>
</template>
