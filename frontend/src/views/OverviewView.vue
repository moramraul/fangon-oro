<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ApiError, request, type EditionSummary } from '../api'
import { useAuthStore } from '../stores/auth'
import EventCover from '../components/events/EventCover.vue'
import '../styles/overview.css'
import '../styles/stats.css'

interface Standing {
  id: string
  name: string
  avatar: string | null
  points: number
  rank: number
}
interface EditionEvent {
  isTest: boolean
  editionId: string
  image: string | null
  id: string
  name: string
  startDate: string
  endDate: string | null
  status: string
  participantCount: number
  canVote: boolean
  hasVoted: boolean
}
interface Overview {
  publication: {
    state: 'hidden' | 'revealing' | 'published' | 'admin'
    nextRevealAt: string | null
  }
  edition: EditionSummary
  editions: EditionSummary[]
  year: number
  rankingYear: number
  serverTime: string
  standings: Standing[]
  events: EditionEvent[]
}
const auth = useAuthStore()
const data = ref<Overview | null>(null)
const tab = ref<'events' | 'ranking'>('events')
const previousEvent = ref<EditionEvent>()
let fallbackEdition = ''
function latest(events: EditionEvent[]) {
  return events
    .slice()
    .sort((a, b) => Date.parse(b.endDate ?? b.startDate) - Date.parse(a.endDate ?? a.startDate))
    .slice(0, 1)
}
const loading = ref(true)
const error = ref('')
const now = ref(Date.now())
let offset = 0
let timer: ReturnType<typeof setInterval> | undefined
let refreshTimer: ReturnType<typeof setInterval> | undefined
let refreshing = false
const groups = computed(() => {
  const events = data.value?.events ?? []
  const past = (event: EditionEvent) =>
    event.status === 'closed' || (!!event.endDate && Date.parse(event.endDate) <= now.value)
  return [
    {
      key: 'upcoming',
      title: 'Próximos eventos',
      icon: '◇',
      events: events
        .filter(
          (event) =>
            !past(event) && (event.status !== 'open' || Date.parse(event.startDate) > now.value),
        )
        .sort((a, b) => Date.parse(a.startDate) - Date.parse(b.startDate)),
    },
    {
      key: 'active',
      title: 'Eventos activos',
      icon: '◷',
      events: events.filter(
        (event) =>
          !past(event) && event.status === 'open' && Date.parse(event.startDate) <= now.value,
      ),
    },
    {
      key: 'past',
      title: 'Eventos pasados',
      icon: '≡',
      events: events.some(past)
        ? latest(events.filter(past))
        : previousEvent.value
          ? [previousEvent.value]
          : [],
    },
  ]
})
const topFive = computed(() => data.value?.standings.slice(0, 5) ?? [])
function resultsVisible(event: EditionEvent) {
  return (
    event.isTest ||
    data.value?.publication.state === 'admin' ||
    data.value?.editions.some((e) => e.id === event.editionId && e.resultsPublished !== false)
  )
}
const dates = new Intl.DateTimeFormat('es-ES', {
  day: 'numeric',
  month: 'short',
  timeZone: 'Europe/Madrid',
})
function date(value: string) {
  return dates.format(new Date(value))
}
function editionTag(event: EditionEvent) {
  const edition = data.value?.editions.find((item) => item.id === event.editionId)
  return edition ? `#fangon${edition.number}` : null
}
function message(cause: unknown) {
  if (cause instanceof ApiError && cause.status === 401) auth.logout()
  return cause instanceof Error ? cause.message : 'No hemos podido cargar la información.'
}
async function load(silent = false) {
  if (!auth.token || refreshing) return
  refreshing = true
  if (!silent) loading.value = true
  error.value = ''
  try {
    data.value = await request<Overview>('/overview', {}, auth.token)
    offset = Date.parse(data.value.serverTime) - Date.now()
    now.value = Date.now() + offset
    const current = data.value
    if (
      !current.events.some((e) => e.status === 'closed') &&
      current.editions.some((e) => e.status === 'closed') &&
      fallbackEdition !== current.edition.id
    ) {
      previousEvent.value = undefined
      try {
        const past = await request<{ events: EditionEvent[] }>(
          '/overview?edition=global',
          {},
          auth.token,
        )
        previousEvent.value = latest(past.events.filter((e) => e.status === 'closed'))[0]
        fallbackEdition = current.edition.id
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) throw cause
        // Retry the optional preview on the next refresh.
      }
    }
  } catch (cause) {
    error.value = message(cause)
  } finally {
    loading.value = false
    refreshing = false
  }
}
onMounted(() => {
  void load()
  timer = setInterval(() => {
    now.value = Date.now() + offset
  }, 1000)
  refreshTimer = setInterval(() => void load(true), 30000)
})
onUnmounted(() => {
  clearInterval(timer)
  clearInterval(refreshTimer)
})
</script>

<template>
  <section class="overview" aria-label="Vista general del Fangón de Oro" :aria-busy="loading">
    <header class="overview-hero">
      <img
        class="overview-art"
        src="/images/fangon-home-2027.png"
        alt=""
        width="1068"
        height="1472"
        fetchpriority="high"
      />
      <h1 class="overview-hero-title">
        <span>Fangón de Oro {{ data?.edition?.number }}</span
        >¿Quién será<br />el ganador?
      </h1>
    </header>
    <div class="overview-content">
      <p v-if="loading" class="overview-message" role="status">Cargando la edición…</p>
      <div v-if="error" class="overview-error" role="alert">
        <p>{{ error }}</p>
        <button class="overview-button" type="button" @click="load()">Volver a intentar</button>
      </div>
      <template v-if="data && !loading">
        <nav class="stats-switch home-switch" aria-label="Contenido de inicio">
          <button type="button" :aria-pressed="tab === 'events'" @click="tab = 'events'">
            Eventos
          </button>
          <button type="button" :aria-pressed="tab === 'ranking'" @click="tab = 'ranking'">
            Clasificación
          </button>
        </nav>
        <section v-if="tab === 'ranking'" aria-label="Clasificación general de la edición actual">
          <template v-if="['admin', 'published'].includes(data.publication.state)">
            <ol v-if="topFive.length" class="home-top">
              <li v-for="entry in topFive" :key="entry.id" :data-rank="entry.rank">
                <span>{{ entry.rank }}.º</span>
                <img v-if="entry.avatar" :src="entry.avatar" alt="" />
                <span v-else class="home-initial">{{ entry.name.slice(0, 1).toUpperCase() }}</span>
                <strong>{{ entry.name }}</strong
                ><b>{{ entry.points }} pts</b>
              </li>
            </ol>
            <p v-else class="overview-message">
              La clasificación se actualizará al cerrar el primer evento.
            </p>
            <a class="home-full" href="#/rankings">Ver clasificación completa →</a>
          </template>
          <p v-else class="overview-message">
            La clasificación estará disponible al finalizar la gala.
          </p>
        </section>
        <template v-else>
          <section
            v-for="group in groups"
            :key="group.key"
            class="overview-panel"
            :aria-labelledby="`overview-${group.key}`"
          >
            <header class="overview-panel-heading">
              <h2 :id="`overview-${group.key}`">
                <span aria-hidden="true">{{ group.icon }}</span> {{ group.title }}
              </h2>
              <a v-if="group.key === 'past'" class="overview-text-button" href="#/events/past"
                >Ver todos ›</a
              >
              <span v-else class="overview-event-count">{{ group.events.length }}</span>
            </header>
            <p v-if="!group.events.length" class="overview-message">
              {{
                group.key === 'active'
                  ? 'No hay votaciones abiertas ahora mismo.'
                  : group.key === 'upcoming'
                    ? 'Todavía no hay próximos eventos en esta edición.'
                    : 'Todavía no hay eventos finalizados en esta edición.'
              }}
            </p>
            <ul v-else class="overview-event-list">
              <li v-for="event in group.events" :key="event.id" class="overview-event">
                <EventCover class="overview-event-cover" :image="event.image" />
                <div class="overview-event-info">
                  <h3>{{ event.name }}</h3>
                  <span v-if="event.isTest" class="event-test-tag">Evento de pruebas</span>
                  <span v-if="editionTag(event)" class="overview-event-edition">{{
                    editionTag(event)
                  }}</span>
                  <p>{{ event.participantCount }} participantes</p>
                  <p>
                    Inicio: <time :datetime="event.startDate">{{ date(event.startDate) }}</time>
                  </p>
                  <p>
                    Fin:
                    <time v-if="event.endDate" :datetime="event.endDate">{{
                      date(event.endDate)
                    }}</time
                    ><span v-else>Sin fecha de cierre</span>
                  </p>
                </div>
                <a
                  v-if="group.key === 'active' && event.canVote"
                  class="overview-button overview-button--gold"
                  :href="`#/events/${event.id}/vote`"
                  >{{ event.hasVoted ? 'Ver tus votos' : 'Votar' }}</a
                >
                <a
                  v-else-if="group.key === 'past' && resultsVisible(event)"
                  class="overview-button"
                  :href="
                    event.isTest
                      ? `#/responses/events/${event.id}`
                      : `#/rankings/events/${encodeURIComponent(event.id)}`
                  "
                  >{{ event.isTest ? 'Ver respuestas' : 'Ver resultados' }}</a
                >
                <span v-else class="overview-event-label">{{
                  group.key === 'upcoming'
                    ? 'Próximamente'
                    : group.key === 'past'
                      ? 'Finalizado'
                      : 'En curso'
                }}</span>
              </li>
            </ul>
          </section>
        </template>
        <a
          v-for="edition in data.editions.filter(
            (item) => item.status === 'closed' && item.resultsPublished === false,
          )"
          :key="edition.id"
          class="overview-gala-link"
          :href="`#/reveal/${edition.id}`"
        >
          <span class="overview-gala-copy">
            <span class="overview-gala-edition">{{ edition.name }}</span>
            <span class="overview-gala-title">Seguir la gala</span>
          </span>
          <span class="overview-gala-arrow" aria-hidden="true">→</span>
        </a>
      </template>
    </div>
  </section>
</template>
