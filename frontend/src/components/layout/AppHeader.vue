<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useAuthStore } from '../../stores/auth'
import { useHashRoute } from '../../composables/useHashRoute'
import { closedEditions, refreshWinners } from '../../composables/useWinners'

defineProps<{ authenticated: boolean }>()
const auth = useAuthStore()
const route = useHashRoute()
watch(
  () => auth.token,
  (token) => void refreshWinners(token),
  { immediate: true },
)
const latestGala = computed(() => closedEditions.value[0])
let editionsTimer: ReturnType<typeof setInterval>
function refreshEditions() {
  if (auth.token && !document.hidden) void refreshWinners(auth.token)
}
const menuOpen = ref(false)
const accountMenu = ref<HTMLElement | null>(null)
const avatarButton = ref<HTMLButtonElement | null>(null)
const initials = computed(() =>
  (auth.user?.name ?? '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase(),
)

function closeOnOutsideClick(event: PointerEvent) {
  if (event.target instanceof Node && !accountMenu.value?.contains(event.target)) {
    menuOpen.value = false
  }
}
function closeOnEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && menuOpen.value) {
    menuOpen.value = false
    avatarButton.value?.focus()
  }
}
function closeOnFocusLeave(event: FocusEvent) {
  if (!(event.relatedTarget instanceof Node) || !accountMenu.value?.contains(event.relatedTarget)) {
    menuOpen.value = false
  }
}
function logout() {
  menuOpen.value = false
  auth.logout()
}
onMounted(() => {
  editionsTimer = setInterval(refreshEditions, 15000)
  document.addEventListener('visibilitychange', refreshEditions)
  document.addEventListener('pointerdown', closeOnOutsideClick)
  document.addEventListener('keydown', closeOnEscape)
  window.addEventListener('hashchange', closeMenu)
})
function closeMenu() {
  menuOpen.value = false
}
onUnmounted(() => {
  clearInterval(editionsTimer)
  document.removeEventListener('visibilitychange', refreshEditions)
  document.removeEventListener('pointerdown', closeOnOutsideClick)
  document.removeEventListener('keydown', closeOnEscape)
  window.removeEventListener('hashchange', closeMenu)
})
</script>

<template>
  <header class="brand">
    <span class="brand-mark" aria-hidden="true">✦</span
    ><a :href="authenticated ? '#/overview' : '#/login'">FANGÓN <span>DE ORO</span></a>
    <nav v-if="authenticated" class="header-navigation" aria-label="Navegación principal">
      <a href="#/rankings" :aria-current="route === 'rankings' ? 'page' : undefined"
        >Clasificaciones</a
      >
      <a href="#/responses" :aria-current="route === 'responses' ? 'page' : undefined"
        >Respuestas</a
      >
      <a href="#/stats">Stats</a>
      <a
        v-if="latestGala"
        :href="`#/reveal/${latestGala.id}`"
        :aria-current="route === 'reveal' ? 'page' : undefined"
        >Ganadores</a
      >
      <div ref="accountMenu" class="account-menu" @focusout="closeOnFocusLeave">
        <button
          ref="avatarButton"
          type="button"
          class="avatar-button"
          :aria-label="`Abrir menú de ${auth.user?.name ?? 'usuario'}`"
          :aria-expanded="menuOpen"
          aria-controls="header-account-options"
          @click="menuOpen = !menuOpen"
        >
          <img v-if="auth.user?.avatar" :src="auth.user.avatar" alt="" />
          <span v-else aria-hidden="true">{{ initials || 'U' }}</span>
        </button>
        <div v-if="menuOpen" id="header-account-options" class="account-options">
          <a href="#/profile" @click="closeMenu">Perfil</a>
          <button type="button" @click="logout">Cerrar sesión</button>
        </div>
      </div>
    </nav>
    <span v-else class="edition">LOS PREMIOS</span>
  </header>
</template>

<style scoped src="../../styles/app-header.css"></style>
