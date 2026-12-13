<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ApiError, request, type EditionSummary } from '../api'
import { useAuthStore } from '../stores/auth'
import '../styles/overview.css'
import '../styles/stats.css'

interface Stats {
  scope: 'edition' | 'global'
  editions: EditionSummary[]
  editionId: string | null
  editionName: string | null
  calculatedAt: string | null
  locked: boolean
  awards: {
    id: string
    title: string
    description: string
    unit?: 'events' | 'people' | 'points-per-event'
    ranking: { id: string; name: string; avatar: string | null; position: number; value: number }[]
  }[]
}
const auth = useAuthStore()
const data = ref<Stats | null>(null)
const loading = ref(true)
const error = ref('')
const selected = ref<string | null>(null)
const availableEditions = computed(() => data.value?.editions ?? [])
const selectedEdition = computed(() =>
  availableEditions.value.find((edition) => edition.id === selected.value),
)
let requestId = 0
let refreshTimer: ReturnType<typeof setInterval>
async function load(selection = selected.value) {
  if (!auth.token) return
  const currentRequest = ++requestId
  selected.value = selection
  loading.value = true
  error.value = ''
  try {
    const response = await request<Stats>(
      selection === null ? '/stats' : `/stats?edition=${encodeURIComponent(selection)}`,
      {},
      auth.token,
    )
    if (currentRequest !== requestId) return
    const latestClosed = response.editions.find((edition) => edition.status === 'closed')
    if (selection === null && latestClosed && latestClosed.id !== response.editionId) {
      await load(latestClosed.id)
      return
    }
    data.value = response
    selected.value = response.scope === 'global' ? 'global' : response.editionId
  } catch (cause) {
    if (currentRequest !== requestId) return
    if (cause instanceof ApiError && cause.status === 401) auth.logout()
    else
      error.value =
        cause instanceof Error ? cause.message : 'No hemos podido cargar las estadísticas.'
  } finally {
    if (currentRequest === requestId) loading.value = false
  }
}
function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase()
}
function formatValue(value: number, unit?: 'events' | 'people' | 'points-per-event') {
  if (unit === 'points-per-event')
    return `${value.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} pts/evento`
  if (unit === 'events') return `${value} ${value === 1 ? 'evento' : 'eventos'}`
  if (unit === 'people') return `${value} ${value === 1 ? 'persona' : 'personas'}`
  return `${value} ${value === 1 ? 'voto' : 'votos'}`
}
const dateFormat = new Intl.DateTimeFormat('es-ES', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Madrid',
})
onMounted(() => {
  void load()
  refreshTimer = setInterval(() => {
    if (
      data.value?.locked &&
      !loading.value &&
      !document.hidden &&
      (selected.value !== 'global' || auth.user?.role === 'ADMIN')
    )
      void load()
  }, 15000)
})
onUnmounted(() => {
  clearInterval(refreshTimer)
  requestId++
})
</script>

<template>
  <section class="stats overview" aria-labelledby="stats-title" :aria-busy="loading">
    <a class="overview-text-button" href="#/overview">← Volver a Home</a>
    <header class="stats-heading">
      <span class="overview-edition">FANGÓN DE ORO</span>
      <h1 id="stats-title">STATS</h1>
      <p v-if="selected === 'global'">Todas las ediciones en números.</p>
      <p v-else>La edición {{ selectedEdition?.number ?? 'actual' }} en números.</p>
    </header>
    <nav class="stats-navigation" aria-label="Elegir estadísticas">
      <button
        v-for="edition in availableEditions"
        :key="edition.id"
        class="overview-button"
        :class="{ 'overview-button--gold': selected === edition.id }"
        :aria-pressed="selected === edition.id"
        type="button"
        @click="load(edition.id)"
      >
        {{ edition.name }}
      </button>
      <button
        class="overview-button"
        v-if="auth.user?.role === 'ADMIN'"
        :class="{ 'overview-button--gold': selected === 'global' }"
        :aria-pressed="selected === 'global'"
        type="button"
        @click="load('global')"
      >
        Globales
      </button>
    </nav>
    <p v-if="loading" class="overview-message" role="status">Cargando estadísticas…</p>
    <div v-else-if="error" class="overview-error" role="alert">
      <p>{{ error }}</p>
      <button class="overview-button" type="button" @click="load()">Volver a intentar</button>
    </div>
    <p v-else-if="data?.locked" class="overview-message" role="status">
      Las estadísticas estarán disponibles cuando se revele el ganador de la temporada.
      <a v-if="selectedEdition?.status === 'closed'" :href="`#/reveal/${selectedEdition.id}`">
        Seguir la revelación
      </a>
    </p>
    <p v-else-if="!data?.awards.length" class="overview-message" role="status">
      Aún no hay estadísticas para mostrar
    </p>
    <template v-else>
      <p v-if="data.calculatedAt" class="overview-ranking-edition stats-updated">
        Actualizada el {{ dateFormat.format(new Date(data.calculatedAt)) }}
      </p>
      <div class="stats-grid">
        <section
          v-for="award in data.awards"
          :key="award.id"
          class="stats-card"
          :aria-labelledby="`stats-${award.id}`"
        >
          <header class="stats-card-heading">
            <h2 :id="`stats-${award.id}`">{{ award.title }}</h2>
            <p class="stats-description">{{ award.description }}</p>
          </header>
          <ol v-if="award.ranking.length" class="stats-leaderboard">
            <li
              v-for="(person, index) in award.ranking"
              :key="person.id"
              :class="{ 'stats-leader': index === 0 }"
            >
              <span class="stats-position">{{ person.position }}.º</span>
              <strong class="stats-name">{{ person.name }}</strong>
              <span class="stats-value">{{ formatValue(person.value, award.unit) }}</span>
              <div v-if="index === 0" class="stats-avatar">
                <img v-if="person.avatar" :src="person.avatar" alt="" />
                <span v-else aria-hidden="true">{{ initials(person.name) }}</span>
              </div>
            </li>
          </ol>
          <p v-else class="stats-description stats-empty">Aún no hay clasificados.</p>
        </section>
      </div>
    </template>
  </section>
</template>
