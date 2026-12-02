<script setup lang="ts">
import { ref, watch } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import AppSidebar from '@/components/AppSidebar.vue'
import AppTopbar from '@/components/AppTopbar.vue'
import MobileTabBar from '@/components/nav/MobileTabBar.vue'
import MobileMoreSheet from '@/components/nav/MobileMoreSheet.vue'
import ToastContainer from '@/components/ui/Toast.vue'
import NavigationProgress from '@/components/NavigationProgress.vue'
import GlobalSearch from '@/components/GlobalSearch.vue'
import IpPanel from '@/components/ip/IpPanel.vue'
import KeyboardShortcutsHelp from '@/components/KeyboardShortcutsHelp.vue'
import { useBreakpoint } from '@/composables/useBreakpoint'
import { useGlobalShortcuts } from '@/composables/useShortcuts'

const searchOpen = ref(false)
const helpOpen = ref(false)
const moreOpen = ref(false)
const { isMobile } = useBreakpoint()
const route = useRoute()

// The More sheet must not outlive the context it was opened in.
watch(
  () => route.fullPath,
  () => (moreOpen.value = false),
)
watch(isMobile, (m) => {
  if (!m) moreOpen.value = false
})
// Never let two overlays fight over Esc / focus.
watch(searchOpen, (open) => {
  if (open) moreOpen.value = false
})

useGlobalShortcuts({
  onSearch: () => (searchOpen.value = true),
  onHelp: () => (helpOpen.value = true),
})
</script>

<template>
  <div class="flex h-full bg-bg text-fg">
    <NavigationProgress />
    <AppSidebar v-if="!isMobile" />
    <div class="flex-1 flex flex-col min-w-0">
      <AppTopbar @open-search="searchOpen = true" />
      <!-- Under md the fixed tab bar (60px + safe area) must never cover content. -->
      <main :class="['flex-1 overflow-y-auto', isMobile ? 'pb-(--nf-tabbar-h)' : '']">
        <!-- Leaving is a quick fade; arriving is handled by `.nf-stagger` on
             each page root, which sequences the page's own sections. Doing
             both here would stack two animations on the same frames. -->
        <RouterView v-slot="{ Component }">
          <Transition
            mode="out-in"
            leave-active-class="transition-opacity duration-75 ease-soft"
            leave-from-class="opacity-100"
            leave-to-class="opacity-0"
          >
            <component :is="Component" />
          </Transition>
        </RouterView>
      </main>
    </div>
    <template v-if="isMobile">
      <MobileTabBar @open-search="searchOpen = true" @open-more="moreOpen = true" />
      <MobileMoreSheet :open="moreOpen" @close="moreOpen = false" />
    </template>
    <GlobalSearch :open="searchOpen" @close="searchOpen = false" />
    <KeyboardShortcutsHelp :open="helpOpen" @close="helpOpen = false" />
    <IpPanel />
    <ToastContainer />
  </div>
</template>
