<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import GalaCard from '../components/gala/GalaCard.vue'
import { request, withRequestTimeout, type Gala, type GalaEntry } from '../api'
import { useAuthStore } from '../stores/auth'
import '../styles/gala.css'

const auth = useAuthStore()
const data = ref<Gala | null>(null)
const visible = ref<Map<number, GalaEntry>>(new Map())
const animated = ref(new Set<number>())
const celebrating = ref(false)
const animationsPending = ref(false)
const error = ref('')
const remaining = ref(0)
const resultsAvailable = ref(false)
let serverAnchor = 0
let clientAnchor = 0
let lastAttempt = -Infinity
let clock: ReturnType<typeof setInterval>
let controller: AbortController | undefined
const REVEAL_GAP_MS = 5000
const revealQueue: { entry: GalaEntry; celebrate: boolean }[] = []
let revealTimer: ReturnType<typeof setTimeout> | undefined
let lastReveal = -Infinity

const seconds = computed(() => Math.ceil(remaining.value / 1000))
const countdown = computed(() =>
  [Math.floor(seconds.value / 60), seconds.value % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':'),
)
const ranks = computed(() => {
  const positions = data.value?.nextPositions ?? []
  const first = positions[0]
  const last = positions.at(-1)
  return first === last ? `${first}.º` : `${first}.º – ${last}.º`
})
const finalAnimation = computed(() => data.value?.status === 'COMPLETE' && animationsPending.value)
const complete = computed(() => data.value?.status === 'COMPLETE' && !animationsPending.value)
const winners = computed(() => [...visible.value.values()].filter((entry) => entry.position === 1))

function show(entry: GalaEntry, animate: boolean) {
  visible.value.set(entry.slot, entry)
  if (animate) animated.value.add(entry.slot)
}

function apply(result: Gala) {
  const initial = !data.value
  const previousBatch = data.value?.currentBatch ?? 0
  const previous = new Set(data.value?.ranking.map((entry) => entry.slot))
  data.value = result
  const fresh = result.ranking.filter((entry) => !previous.has(entry.slot)).reverse()
  if (
    initial ||
    !fresh.length ||
    result.currentBatch > previousBatch + 1 ||
    document.hidden ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    fresh.forEach((entry) => show(entry, false))
    return
  }
  revealQueue.push(
    ...fresh.map((entry) => ({
      entry,
      celebrate: result.status === 'COMPLETE' && entry.slot === 1,
    })),
  )
  animationsPending.value = true
  scheduleNextReveal()
}

function scheduleNextReveal() {
  if (revealTimer !== undefined || !revealQueue.length) return
  const delay = Math.max(250, REVEAL_GAP_MS - (performance.now() - lastReveal))
  revealTimer = setTimeout(() => {
    revealTimer = undefined
    const next = revealQueue.shift()!
    show(next.entry, true)
    lastReveal = performance.now()
    if (next.celebrate) celebrating.value = true
    animationsPending.value = revealQueue.length > 0
    scheduleNextReveal()
  }, delay)
}

function updateClock() {
  const now = serverAnchor + performance.now() - clientAnchor
  const next = data.value?.nextRevealAt
  remaining.value = next ? Math.max(0, Date.parse(next) - now) : 0
  const availableAt = data.value?.resultsAvailableAt
  resultsAvailable.value = !availableAt || now >= Date.parse(availableAt)
}

async function load() {
  if (!auth.token || controller) return
  const requestController = new AbortController()
  controller = requestController
  lastAttempt = performance.now()
  try {
    const id = location.hash.split('/')[2] ?? ''
    const result = await withRequestTimeout(
      (signal) =>
        request<Gala>(`/editions/${encodeURIComponent(id)}/gala`, { signal }, auth.token!),
      requestController.signal,
    )
    if (requestController.signal.aborted) return
    clientAnchor = performance.now()
    serverAnchor = Date.parse(result.serverNow) + (clientAnchor - lastAttempt) / 2
    apply(result)
    updateClock()
    error.value = ''
  } catch (cause) {
    if (!requestController.signal.aborted)
      error.value = cause instanceof Error ? cause.message : 'No se pudo cargar la clasificación.'
  } finally {
    if (controller === requestController) controller = undefined
  }
}

function tick() {
  updateClock()
  if (document.hidden || (data.value?.status === 'COMPLETE' && !error.value)) return
  const interval = data.value?.nextRevealAt && remaining.value === 0 ? 1500 : 15000
  if (performance.now() - lastAttempt >= interval) void load()
}

function onVisibility() {
  if (!document.hidden) {
    updateClock()
    void load()
  }
}

function reset() {
  controller?.abort()
  controller = undefined
  clearTimeout(revealTimer)
  revealTimer = undefined
  revealQueue.length = 0
  lastReveal = -Infinity
  animationsPending.value = false
  celebrating.value = false
  visible.value.clear()
  animated.value.clear()
  data.value = null
  error.value = ''
}

function onRouteChange() {
  reset()
  if (location.hash.startsWith('#/reveal/')) void load()
}

onMounted(() => {
  void load()
  clock = setInterval(tick, 250)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('hashchange', onRouteChange)
})
onUnmounted(() => {
  reset()
  clearInterval(clock)
  document.removeEventListener('visibilitychange', onVisibility)
  window.removeEventListener('hashchange', onRouteChange)
})
</script>

<template>
  <section class="gala" aria-labelledby="gala-title">
    <a class="gala-back" href="#/overview">← Inicio</a>
    <header class="gala-header">
      <img src="/favicon.png" alt="Emblema del Fangón de Oro" width="116" height="116" />
      <h1 id="gala-title">FANGÓN DE ORO {{ data?.edition.number ?? '' }}</h1>
      <p>Clasificación final de la temporada</p>
    </header>

    <p v-if="error" class="gala-error" role="alert">
      {{ error }}
      <button type="button" @click="load">Volver a intentar</button>
    </p>
    <p v-if="!data && !error" class="gala-message" role="status">Cargando la gala…</p>
    <p v-else-if="data?.status === 'HIDDEN'" class="gala-message">
      La gala comenzará al cerrar la temporada.
    </p>
    <template v-else-if="data">
      <section class="gala-countdown" aria-labelledby="gala-countdown-title">
        <template v-if="data.nextRevealAt">
          <h2 id="gala-countdown-title">Próxima revelación</h2>
          <span class="gala-time" role="timer">{{ countdown }}</span>
          <p>Puestos {{ ranks }}</p>
        </template>
        <div v-else aria-live="polite">
          <h2 id="gala-countdown-title">
            {{ finalAnimation ? 'Revelación final' : 'Clasificación final completa' }}
          </h2>
          <div v-if="complete && resultsAvailable" class="gala-complete-links">
            <a :href="`#/rankings/editions/${data.edition.id}`">Ver puntuaciones y resultados</a>
            <a :href="`#/winners/editions/${data.edition.id}`">Ver premios</a>
          </div>
        </div>
        <div v-if="data.totalParticipants" class="gala-progress">
          <div class="gala-segments" aria-hidden="true">
            <span
              v-for="batch in data.totalBatches"
              :key="batch"
              :class="{ lit: batch <= data.currentBatch }"
            />
          </div>
          <p role="status">
            {{ visible.size }} de {{ data.totalParticipants }} participantes revelados
          </p>
        </div>
      </section>
      <div v-if="complete && winners.length" class="gala-winner" :class="{ celebrating }">
        <div v-if="celebrating" class="gala-confetti" aria-hidden="true">
          <i
            v-for="n in 44"
            :key="n"
            :style="{
              '--angle': `${n * 137.5}deg`,
              '--distance': `${56 + ((n * 37) % 155)}px`,
              '--spin': `${180 + ((n * 113) % 540)}deg`,
              '--delay': `${(n % 11) * 28}ms`,
            }"
          />
        </div>
        <h2>
          {{ winners.length > 1 ? 'Ganadores' : 'Ganador' }} del Fangón de Oro
          {{ data.edition.number }}
        </h2>
        <p>{{ winners.map((entry) => entry.name).join(' · ') }}</p>
      </div>
      <ol class="gala-grid" aria-label="Clasificación final">
        <li
          v-for="slot in data.totalParticipants"
          :key="slot"
          class="gala-card"
          :class="{
            revealed: visible.has(slot),
            unlocking: animated.has(slot),
            champion: celebrating && slot === 1,
          }"
        >
          <span v-if="!visible.has(slot)" class="gala-place">{{ slot }}.º</span>
          <GalaCard
            v-if="visible.has(slot)"
            :entry="visible.get(slot)!"
            :edition-number="data.edition.number"
          />
          <div v-else class="gala-locked">
            <span class="gala-lock" aria-hidden="true"></span>
            <span>Por revelar</span>
          </div>
        </li>
      </ol>
    </template>
  </section>
</template>
